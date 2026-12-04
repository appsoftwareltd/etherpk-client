import { languages } from '@codemirror/language-data'
import { describe, expect, it } from 'vitest'

import { findCodeLanguage, SHORT_LANGUAGE_NAMES } from './code-languages'

// Editor Content Rules → Fenced Code Blocks → Presentation: the words that name a language.
describe('the language a fence’s word names', () => {
    const named = (word: string, inEditor = false) => findCodeLanguage(word, inEditor)?.name ?? null

    it('is found by its name or an alias of the grammar list, in any case', () => {
        expect(named('python')).toBe('Python')
        expect(named('Python')).toBe('Python')
        expect(named('js')).toBe('JavaScript')
        expect(named('bash')).toBe('Shell')
    })

    it('is found by a short name the grammar list does not carry: py, rs, kt, md', () => {
        expect(named('py')).toBe('Python')
        expect(named('rs')).toBe('Rust')
        expect(named('kt')).toBe('Kotlin')
        expect(named('md')).toBe('Markdown')
        expect(named('PY')).toBe('Python')
    })

    it('is none for a word that names no language', () => {
        expect(named('garden')).toBeNull()
        expect(named('')).toBeNull()
    })

    it('is none for a word EtherPK or a person uses for something else, though a grammar has it as a file extension', () => {
        // `.map` is a JSON source map and `.text` a LaTeX file: a Map Block's text and a plain-text block are neither.
        expect(named('map')).toBeNull()
        expect(named('text')).toBeNull()
        expect(named('cfg')).toBeNull()
    })

    it('is the short name’s language in the editor too, ahead of an alias found inside the word', () => {
        // The editor also takes an alias found inside the word: `js` is inside `cljs`, and `ts` inside `kts`.
        expect(named('cljs', true)).toBe('ClojureScript')
        expect(named('kts', true)).toBe('Kotlin')
        expect(named('py', true)).toBe('Python')
    })
})

describe('the short names', () => {
    const byName = new Map(languages.map((language) => [language.name, language]))

    it('each name a language of the grammar list, by one of its file extensions', () => {
        for (const [word, name] of Object.entries(SHORT_LANGUAGE_NAMES)) {
            const language = byName.get(name)
            expect(language, `${word} names ${name}, which the grammar list does not have`).toBeDefined()
            // A short name is one a person already knows the language by: its file's ending, or `golang`.
            if (word !== 'golang') expect(language!.extensions, `${word} is no file extension of ${name}`).toContain(word)
        }
    })

    it('never stand in for a word the grammar list already names a language by', () => {
        const known = new Set(languages.flatMap((language) => [language.name.toLowerCase(), ...language.alias]))
        for (const word of Object.keys(SHORT_LANGUAGE_NAMES)) expect(known.has(word), `${word} is already a name or an alias`).toBe(false)
    })

    it('leave every name and alias of the grammar list naming the language it did', () => {
        for (const language of languages) {
            for (const word of [language.name, ...language.alias]) {
                // Two languages can share an alias; the list's own first match is the answer, as before.
                const first = languages.find((other) => other.name.toLowerCase() === word.toLowerCase() || other.alias.includes(word.toLowerCase()))
                expect(findCodeLanguage(word)?.name, word).toBe(first?.name)
            }
        }
    })

    it('answer the same in the editor as on a published site and in a quoted block, for every word either knows exactly', () => {
        const words = [...languages.flatMap((language) => [language.name, ...language.alias]), ...Object.keys(SHORT_LANGUAGE_NAMES)]
        for (const word of words) expect(findCodeLanguage(word, true)?.name, word).toBe(findCodeLanguage(word)?.name)
    })
})
