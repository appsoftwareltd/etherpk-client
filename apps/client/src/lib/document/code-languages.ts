/**
 * The grammar for a [[Fenced Code Block]]'s info-string, from the registry the editor nests inside
 * fences (`@codemirror/language-data`, see `view/augmentations/code-highlight.ts`). Every surface
 * that highlights code outside an editor - the publisher (`publish/highlight.ts`) and the
 * read-only quotes (`code-tokens.ts`) - resolves a language here, so each knows the languages
 * the editor knows, by the same names and aliases.
 *
 * A word names a language by the registry's name for it or one of its aliases, in any case, or by
 * one of the short names people write that the registry lacks ({@link SHORT_LANGUAGE_NAMES}: `py`,
 * `rs`, `kt`). The editor asks here as well ({@link findCodeLanguage} with `inEditor`), so a word
 * colours a block in the editor exactly when it does on a published site and in a quoted block.
 *
 * The editor alone goes one step further, as `@codemirror/lang-markdown` always has: an alias found
 * inside the word. That reads `text`, `plaintext` and `context` as LaTeX (alias `tex`), so a
 * plain-text block turns into a LaTeX one, `%` starting a comment. The step is kept for the editor,
 * last, and not repeated for the other surfaces.
 */

import { LanguageDescription, type LanguageSupport } from '@codemirror/language'
import { languages } from '@codemirror/language-data'

/**
 * Short names for a language that the registry has no name or alias for, each its file's ending but
 * `golang`. A table, not every file extension the registry lists: `.text` is a LaTeX file and
 * `.map` a JSON one there, and a block of plain text or a Map Block's own text is neither.
 */
export const SHORT_LANGUAGE_NAMES: Readonly<Record<string, string>> = {
    py: 'Python',
    rs: 'Rust',
    kt: 'Kotlin',
    kts: 'Kotlin',
    md: 'Markdown',
    hs: 'Haskell',
    pl: 'Perl',
    jl: 'Julia',
    erl: 'Erlang',
    clj: 'Clojure',
    cljs: 'ClojureScript',
    ps1: 'PowerShell',
    fs: 'F#',
    ml: 'OCaml',
    proto: 'ProtoBuf',
    h: 'C',
    hpp: 'C++',
    cc: 'C++',
    cxx: 'C++',
    htm: 'HTML',
    patch: 'diff',
    cr: 'Crystal',
    f90: 'Fortran',
    wat: 'WebAssembly',
    golang: 'Go',
}

/**
 * The language a fence's word names, or null. `inEditor` adds the editor's last step: an alias found
 * inside the word, tried only when the word names nothing exactly, so `cljs` is ClojureScript and
 * never the `js` inside it.
 */
export function findCodeLanguage(word: string, inEditor = false): LanguageDescription | null {
    const key = word.toLowerCase()
    if (key === '') return null
    const exact = LanguageDescription.matchLanguageName(languages, key, false)
    if (exact) return exact
    const short = Object.hasOwn(SHORT_LANGUAGE_NAMES, key) ? SHORT_LANGUAGE_NAMES[key] : undefined
    if (short) return languages.find((language) => language.name === short) ?? null
    return inEditor ? LanguageDescription.matchLanguageName(languages, key, true) : null
}

const loaded = new Map<string, Promise<LanguageSupport | null>>()

/** The grammar for an info-string, loaded once; null for a language the editor does not know either. */
export async function loadCodeLanguage(lang: string): Promise<LanguageSupport | null> {
    const key = lang.toLowerCase()
    let pending = loaded.get(key)
    if (!pending) {
        const description = findCodeLanguage(key)
        pending = description ? description.load().catch(() => null) : Promise.resolve(null)
        loaded.set(key, pending)
    }
    return pending
}
