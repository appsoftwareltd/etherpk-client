import { describe, expect, it } from 'vitest'

import { composerPlaceholder, needsPrompt, openingGrant, promptFromSelection, questionText, savedState, TICK_CHOICES, tickChoiceOf, tickChoicesFor, type TurnSide } from './model'

describe('what a new chat reads first (ADR 0147, amended 2026-10-16)', () => {
    it('reads the outline around its bullet when that bullet has siblings or ancestors', () => {
        expect(openingGrant('- water the beans\n- see [[Kitchen]]')).toBe('block')
    })

    it('reads the document when there is no outline around it: no bullet, or a bullet on its own', () => {
        expect(openingGrant(null)).toBe('document')
        expect(openingGrant('')).toBe('document')
        expect(openingGrant('  \n')).toBe('document')
    })
})

describe('sending with no prompt', () => {
    it('is allowed where the context can hold the question: the outline, the document, or the document and its links', () => {
        expect(needsPrompt('block')).toBe(false)
        expect(needsPrompt('document')).toBe(false)
        expect(needsPrompt('links')).toBe(false)
    })

    it('needs a prompt with nothing else sent, or the whole graph, which has no one place the question could be', () => {
        expect(needsPrompt('nothing')).toBe(true)
        expect(needsPrompt('graph')).toBe(true)
    })

    it('says in the field what Send will do', () => {
        expect(composerPlaceholder('block')).toBe('Send block siblings and ancestors')
        expect(composerPlaceholder('document')).toBe('Send this document')
        expect(composerPlaceholder('links')).toBe('Send this document and its links')
        expect(composerPlaceholder('nothing')).toBe('Prompt the agent')
        expect(composerPlaceholder('graph')).toBe('Prompt the agent')
    })

    it('reads, wherever the turn is shown, as what was sent', () => {
        expect(questionText({ question: '  ', grant: 'document', images: [] })).toBe('Sent this document')
        expect(questionText({ question: '', grant: 'block', images: [] })).toBe('Sent block siblings and ancestors')
        expect(questionText({ question: ' What grows in shade? ', grant: 'document', images: [] })).toBe('What grows in shade?')
        // A picture sent on its own is the question: it says nothing in words.
        expect(questionText({ question: '', grant: 'nothing', images: [{ id: 'i1', name: 'leaf.png', blob: new Blob() }] })).toBe('')
    })
})

describe('how much of a chat is saved', () => {
    const exchange = (over: { answer?: string; status?: 'streaming' | 'done' | 'stopped' | 'failed'; questionSaved?: boolean; answerSaved?: boolean }) => ({
        answer: 'Beans.',
        status: 'done' as const,
        questionSaved: false,
        answerSaved: false,
        ...over,
    })

    it("counts the person's turns and the model's apart, an answer that never came being no turn", () => {
        expect(savedState({ exchanges: [exchange({})] as never })).toBe('Unsaved')
        expect(savedState({ exchanges: [exchange({ questionSaved: true }), exchange({ answerSaved: true })] as never })).toBe('Saved 2 of 4 turns')
        expect(savedState({ exchanges: [exchange({ questionSaved: true, answer: '', status: 'failed' })] as never })).toBe('Saved 1 of 1 turn')
    })
})

describe('the message a Transient Chat starts with', () => {
    it('leaves a blank line after the selected text for a question', () => {
        expect(promptFromSelection('Water the beans')).toBe('Water the beans\n\n')
    })

    it('is empty with nothing selected', () => {
        expect(promptFromSelection('')).toBe('')
    })
})

describe('the choices of turns to save', () => {
    type Turn = { side: TurnSide; ticked: boolean }
    /** The turns ticked as a choice ticks them. */
    const applied = (turns: readonly Turn[], sides: readonly TurnSide[]): Turn[] => turns.map((turn) => ({ side: turn.side, ticked: sides.includes(turn.side) }))
    const ticks = (turns: readonly Turn[]) => turns.map((turn) => turn.ticked).join()

    /** Every chat of up to three exchanges, each with or without an answer, with every ticking of its turns. */
    function* everyTicking(): Generator<Turn[]> {
        for (let exchanges = 1; exchanges <= 3; exchanges++) {
            for (let answered = 0; answered < 1 << exchanges; answered++) {
                const sides: TurnSide[] = []
                for (let index = 0; index < exchanges; index++) sides.push('question', ...(answered & (1 << index) ? (['answer'] as const) : []))
                for (let ticked = 0; ticked < 1 << sides.length; ticked++) yield sides.map((side, index) => ({ side, ticked: (ticked & (1 << index)) !== 0 }))
            }
        }
    }

    it('names the ticks All, None, Mine or Agent\'s when they are exactly that', () => {
        const turns: Turn[] = [
            { side: 'question', ticked: true },
            { side: 'answer', ticked: true },
            { side: 'question', ticked: true },
        ]
        expect(tickChoiceOf(turns)).toBe('all')
        expect(tickChoiceOf(applied(turns, []))).toBe('none')
        expect(tickChoiceOf(applied(turns, ['question']))).toBe('mine')
        expect(tickChoiceOf(applied(turns, ['answer']))).toBe('agents')
    })

    it('names no choice for turns ticked one by one', () => {
        expect(
            tickChoiceOf([
                { side: 'question', ticked: true },
                { side: 'answer', ticked: true },
                { side: 'question', ticked: false },
                { side: 'answer', ticked: true },
            ]),
        ).toBeNull()
    })

    it('offers Mine and Agent\'s only where the agent has a turn, since without one they tick what All and None tick', () => {
        expect(tickChoicesFor([{ side: 'question' }, { side: 'answer' }]).map((choice) => choice.label)).toEqual(['All', 'None', 'Mine', "Agent's"])
        expect(tickChoicesFor([{ side: 'question' }, { side: 'question' }]).map((choice) => choice.label)).toEqual(['All', 'None'])
    })

    it('reads a choice back from the ticks the choice makes, for every chat and every choice offered', () => {
        for (const turns of everyTicking()) {
            for (const choice of tickChoicesFor(turns)) expect(tickChoiceOf(applied(turns, choice.sides)), `${choice.value} over ${turns.map((turn) => turn.side).join()}`).toBe(choice.value)
        }
    })

    it('never offers two choices that tick the same turns', () => {
        for (const turns of everyTicking()) {
            const made = tickChoicesFor(turns).map((choice) => ticks(applied(turns, choice.sides)))
            expect(new Set(made).size).toBe(made.length)
        }
    })

    it('names a choice exactly when one of the offered choices would tick the turns as they are', () => {
        for (const turns of everyTicking()) {
            const matching = tickChoicesFor(turns).filter((choice) => ticks(applied(turns, choice.sides)) === ticks(turns))
            expect(tickChoiceOf(turns)).toBe(matching[0]?.value ?? null)
        }
    })

    it('has All, None, Mine and Agent\'s, in that order', () => {
        expect(TICK_CHOICES.map((choice) => choice.label)).toEqual(['All', 'None', 'Mine', "Agent's"])
    })
})
