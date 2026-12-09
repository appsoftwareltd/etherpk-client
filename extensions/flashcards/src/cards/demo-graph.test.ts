import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { scanFlashcards } from './scan'
import { sourcesOf, testAliasKey } from './testing'

/**
 * The Client's demo graph (`/demo`) ships Flashcards, so a visitor can open the side bar and start a
 * Review at once. Read here as files, as a graph folder is: the Client names no extension, so the
 * check that its bundle holds Flashcards lives with the extension.
 */
const BUNDLE = resolve(__dirname, '../../../../apps/client/static/demo-graph')

function scanFolder(folder: 'pages' | 'journals') {
    return readdirSync(join(BUNDLE, folder))
        .filter((name) => name.endsWith('.md'))
        .flatMap((name) => {
            const text = readFileSync(join(BUNDLE, folder, name), 'utf8')
            return scanFlashcards(sourcesOf(name.slice(0, -'.md'.length), text, folder === 'pages' ? 'page' : 'journal'), {
                aliasKey: testAliasKey,
                isProtected: () => false,
            })
        })
}

describe('the demo graph', () => {
    const flashcards = [...scanFolder('pages'), ...scanFolder('journals')]

    it('holds Flashcards of every kind: a question with an answer, a Cloze, and one to finish', () => {
        expect(flashcards.filter((flashcard) => flashcard.kind === 'answer').length).toBeGreaterThanOrEqual(3)
        expect(flashcards.filter((flashcard) => flashcard.kind === 'cloze').length).toBeGreaterThanOrEqual(3)
        expect(flashcards.filter((flashcard) => flashcard.kind === 'unfinished')).toHaveLength(1)
    })

    it('has a Cloze with extra information nested under it, and a bullet with two Clozes', () => {
        const clozes = flashcards.filter((flashcard) => flashcard.kind === 'cloze')
        expect(clozes.some((cloze) => cloze.answer.length > 0)).toBe(true)
        const bullets = new Map<string, number>()
        for (const cloze of clozes) bullets.set(`${cloze.document}:${cloze.line}`, (bullets.get(`${cloze.document}:${cloze.line}`) ?? 0) + 1)
        expect([...bullets.values()].some((count) => count >= 2)).toBe(true)
    })

    it('has an answer of nested Blocks', () => {
        expect(flashcards.some((flashcard) => flashcard.kind === 'answer' && flashcard.answer.some((block) => block.depth > 1))).toBe(true)
    })

    it('spreads them over several pages and journal entries, so choosing a concept narrows them', () => {
        const pages = new Set(flashcards.filter((flashcard) => flashcard.documentKind === 'page').map((flashcard) => flashcard.document))
        const journals = new Set(flashcards.filter((flashcard) => flashcard.documentKind === 'journal').map((flashcard) => flashcard.document))
        expect(pages.size).toBeGreaterThanOrEqual(4)
        expect(journals.size).toBeGreaterThanOrEqual(2)
        // A concept linked from more than one document gathers Flashcards from each.
        const documentsOf = (concept: string) => new Set(flashcards.filter((flashcard) => flashcard.concepts.includes(testAliasKey(concept))).map((flashcard) => flashcard.document))
        expect(documentsOf('Monstera').size).toBeGreaterThanOrEqual(2)
    })

    it('stays within one day of new Flashcards, so the first Review shows them all', () => {
        // The default limit of new Flashcards a day (settings.ts).
        expect(flashcards.filter((flashcard) => flashcard.kind !== 'unfinished').length).toBeLessThanOrEqual(20)
    })
})
