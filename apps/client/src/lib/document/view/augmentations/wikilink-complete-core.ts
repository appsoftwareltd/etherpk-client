/**
 * Pure logic for wikilink completion (Dual Mode Editor.md → Wikilink completion),
 * kept free of CodeMirror so it is unit-testable: detecting the `[[` context the
 * cursor sits in, finding a closing `]]` to consume, the frontmatter guard, and
 * turning the candidate snapshot into popover rows. The CM wiring lives in
 * `wikilink-complete.ts`. Mirrors the AS Notes `WikilinkCompletionProvider`.
 */

import { conceptKey } from '../../backlinks/backlink-index'
import type { ConceptCandidate, ConceptCandidateKind } from '../../index-db'
import { parseWikilinks } from '../../wikilink/parser'

/** The innermost unclosed `[[` the cursor sits inside, as columns within a line. */
export interface WikilinkContext {
    /** Column of the innermost unclosed `[[` (its first `[`). */
    open: number
    /** Column where the query text begins (`open + 2`, just past the `[[`). */
    queryFrom: number
    /** Text typed inside the innermost bracket so far (`queryFrom`..cursor). */
    query: string
    /**
     * True when the innermost `[[` is itself inside another unclosed `[[` — i.e. the
     * cursor is in the inner slot of a scoped concept (`[[[[Phys…`). Completion hides
     * scoped concepts here, since inserting bracket-bearing text into an inner slot is
     * confusing; at the top level (`nested: false`) scoped concepts are offered.
     */
    nested: boolean
}

/**
 * The innermost unclosed `[[` in `linePrefix` (the line's text up to the cursor),
 * or null if the cursor is not inside a wikilink. Stack-based, so it resolves the
 * innermost level inside a scoped concept (`[[[[Physics]] Quantum…`).
 */
export function openWikilinkContext(linePrefix: string): WikilinkContext | null {
    const opens: number[] = []
    let i = 0
    while (i < linePrefix.length) {
        if (linePrefix[i] === '[' && linePrefix[i + 1] === '[') {
            opens.push(i)
            i += 2
            continue
        }
        if (linePrefix[i] === ']' && linePrefix[i + 1] === ']') {
            opens.pop()
            i += 2
            continue
        }
        i += 1
    }
    if (opens.length === 0) return null
    const open = opens[opens.length - 1]
    const queryFrom = open + 2
    return { open, queryFrom, query: linePrefix.slice(queryFrom), nested: opens.length > 1 }
}

/**
 * The number of characters from the cursor to just past the `]]` that closes the
 * current innermost link, or -1 if it is unterminated on this line. Used to consume
 * an existing `]]` on accept so editing inside a link never doubles it. `lineSuffix`
 * is the line text from the cursor to the line end. Nested `[[…]]` are skipped.
 */
export function closingBracketOffset(lineSuffix: string): number {
    let depth = 0
    let i = 0
    while (i < lineSuffix.length) {
        if (lineSuffix[i] === '[' && lineSuffix[i + 1] === '[') {
            depth++
            i += 2
            continue
        }
        if (lineSuffix[i] === ']' && lineSuffix[i + 1] === ']') {
            if (depth === 0) return i + 2
            depth--
            i += 2
            continue
        }
        i += 1
    }
    return -1
}

/**
 * The column of the `]]` that closes the innermost balanced link holding `column` strictly between
 * its brackets, or -1. `lineText` is the whole line. Where a `[` is typed, this is the link it is
 * typed inside, whose `]]` a new link opened there must not take for its own.
 */
export function enclosingLinkClose(lineText: string, column: number): number {
    let close = -1
    let width = Infinity
    for (const link of parseWikilinks(lineText)) {
        // link.end is the second `]`: between the brackets is [start + 2, end - 1].
        if (column < link.start + 2 || column > link.end - 1) continue
        if (link.end - link.start < width) {
            width = link.end - link.start
            close = link.end - 1
        }
    }
    return close
}

/**
 * The query to rank while editing a wikilink. For an unterminated link this is simply what
 * has been typed before the caret. For an existing closed link, include the text after the
 * caret up to its matching `]]`: clicking near the start of `[[Test New Page]]` should rank
 * against "Test New Page", not the misleading one-letter prefix under the pointer. `close` is
 * the offset past the link's own `]]` when the caller has decided it ({@link closingBracketOffset}
 * by default), and -1 when the `]]` after the caret belongs to an enclosing link.
 */
export function queryForWikilinkCompletion(
    context: WikilinkContext,
    lineSuffix: string,
    close = closingBracketOffset(lineSuffix),
): string {
    return close < 0
        ? context.query
        : context.query + lineSuffix.slice(0, close - 2)
}

/**
 * Whether `pos` falls within a leading YAML frontmatter block (`---` … `---`).
 * Completion is suppressed there so `[[` while editing the `aliases:` list never
 * triggers. An unterminated opening fence suppresses to end of document.
 */
export function isInFrontmatter(source: string, pos: number): boolean {
    if (!/^---[ \t]*(\n|$)/.test(source)) return false
    const lines = source.split('\n')
    let close = -1
    for (let i = 1; i < lines.length; i++) {
        if (/^(---|\.\.\.)[ \t]*$/.test(lines[i])) {
            close = i
            break
        }
    }
    if (close === -1) return true // unterminated — treat the rest as frontmatter
    const end = lines.slice(0, close + 1).join('\n').length // end of the closing fence line
    return pos <= end
}

/** One popover row: a candidate or the synthesised "Create new" item. */
export interface WikilinkCompletion {
    /** Shown in the popup and matched against the typed query. */
    label: string
    /** Secondary text — kind hint, alias target, or "Not yet created". */
    detail: string
    /** Selects the row's icon and is exposed to the DOM for styling/tests. */
    kind: ConceptCandidateKind | 'create'
    /** Replacement text: the concept's display name + the closing `]]`. */
    insert: string
}

/** Tier nudges (added to the match score). Small, so they only break near-ties. */
const TIER_BOOST: Record<ConceptCandidateKind, number> = { page: 3, journal: 3, alias: 2, pageless: 1 }

const KIND_DETAIL: Record<ConceptCandidateKind, string> = {
    page: 'Page',
    journal: 'Journal',
    alias: '', // replaced by "→ canonical"
    pageless: 'Not yet created',
}

/**
 * The score of a match found only by the starts of words, in order: each run of typed letters
 * begins a later word of the name than the run before it (`qm` and `quame` in Quantum Mechanics).
 * The weakest match there is, kept for a query no name holds.
 */
export const INITIALS_SCORE = 50

/**
 * The scores of a query of several words that the name holds in another order (`notes garden` in
 * Garden Notes): every word at the start of one of the name's words, or one of them inside a word.
 * Below the substring band (150–199), above {@link INITIALS_SCORE}.
 */
const EVERY_WORD_AT_STARTS_SCORE = 120
const EVERY_WORD_SCORE = 100

/** A letter or digit of any script: what a word is made of. Anything else starts a new word. */
const WORD_CHARACTER = /[\p{L}\p{N}]/u
const WORD_RUN = /[\p{L}\p{N}]+/gu
/**
 * A term only of letters and digits. Only such a term is matched by the starts of words: one with
 * punctuation in it (`D-`, `C++`) is being typed as written, and is matched only where it is held.
 */
const ONLY_WORD_CHARACTERS = /^[\p{L}\p{N}]+$/u

/**
 * Where `query` starts a word of `label` after its first (`gar` in Kitchen Garden, Seed-Garden,
 * Shed/Garden), or -1. Both are already lower case.
 */
function wordStartIndex(label: string, query: string): number {
    for (let at = label.indexOf(query, 1); at > 0; at = label.indexOf(query, at + 1)) {
        if (!WORD_CHARACTER.test(label[at - 1])) return at
    }
    return -1
}

/** How `label` holds `term`: where a word starts, only inside a word, or not at all. Both lower case. */
function holds(label: string, term: string): 'start' | 'inside' | null {
    if (label.startsWith(term) || wordStartIndex(label, term) > 0) return 'start'
    return label.includes(term) ? 'inside' : null
}

/**
 * Whether `typed` (letters and digits, lower case) is made of the starts of `words`, in order:
 * each run of it begins a later word than the run before it (`qm`: q starts Quantum, m starts
 * Mechanics; `quame`: qua and me). Words between may be skipped. Letters scattered inside one word
 * never match, so `blg` is not Blog.
 */
function startsOfWords(words: readonly string[], typed: string): boolean {
    // Memoised on (letters matched, first word allowed): without it a long name and query would try
    // every split again from each word.
    const failed = new Set<number>()
    const go = (letter: number, from: number): boolean => {
        if (letter === typed.length) return true
        const key = letter * (words.length + 1) + from
        if (failed.has(key)) return false
        for (let at = from; at < words.length; at++) {
            const word = words[at]
            let shared = 0
            while (shared < word.length && letter + shared < typed.length && word[shared] === typed[letter + shared]) shared++
            // The longest run first: it leaves the fewest letters for the words after.
            for (let taken = shared; taken >= 1; taken--) {
                if (go(letter + taken, at + 1)) return true
            }
        }
        failed.add(key)
        return false
    }
    return typed !== '' && go(0, 0)
}

/** One piece of a typed query: a word, or a quoted phrase that a name must hold as typed. */
export interface MatchTerm {
    text: string
    phrase: boolean
}

/** The words of a query, split on whitespace: what {@link matchScore} matches in any order. */
function wordsOf(query: string): MatchTerm[] {
    return query
        .split(/\s+/)
        .filter((text) => text !== '')
        .map((text) => ({ text, phrase: false }))
}

/**
 * How well `label` matches `query`, or null for no match. Higher is better. An
 * empty query matches everything (so `[[` lists the whole graph). Exact › prefix ›
 * word start › substring › every word in any order › the starts of words — match quality
 * dominates; the small tier boost only breaks ties (Dual Mode Editor.md → Wikilink completion,
 * "fuzzy + boost tiers"). Within word start and substring an earlier match ranks higher; the
 * two bands do not overlap (word start 200–249, substring 150–199).
 */
export function matchScore(label: string, query: string): number | null {
    return matchTermsScore(label, query, wordsOf(query))
}

/**
 * {@link matchScore} for a query already split into terms, as [[Search]] splits it: `whole` is the
 * query as one string (quote marks taken out), and `terms` its words and quoted phrases.
 *
 * - `whole` held by the label scores by where it sits: exact, prefix, word start, substring.
 * - Two or more terms each held by the label, in any order, score {@link EVERY_WORD_SCORE}, or
 *   {@link EVERY_WORD_AT_STARTS_SCORE} when each starts a word.
 * - Otherwise every phrase must be held, and every word held or matched by the starts of the
 *   label's words ({@link INITIALS_SCORE}). A phrase is never matched by the starts of words: it
 *   was quoted to be found as typed. Nor is a word with punctuation in it.
 */
export function matchTermsScore(label: string, whole: string, terms: readonly MatchTerm[]): number | null {
    if (whole === '') return 0
    const l = label.toLowerCase()
    return wholeScore(l, whole.toLowerCase()) ?? termsScore(l, terms)
}

/** Where `label` holds `query` whole: exact, prefix, word start, substring, or null. Both lower case. */
function wholeScore(l: string, q: string): number | null {
    if (l === q) return 400
    if (l.startsWith(q)) return 300
    const word = wordStartIndex(l, q)
    if (word > 0) return 250 - Math.min(word, 50)
    const at = l.indexOf(q)
    return at > 0 ? 200 - Math.min(at, 50) : null
}

/** How `label` (lower case) matches the terms one by one, when it does not hold the query whole. */
function termsScore(l: string, terms: readonly MatchTerm[]): number | null {
    const lowered = terms.map((term) => ({ text: term.text.toLowerCase(), phrase: term.phrase }))
    if (lowered.length === 0) return null
    const held = lowered.map((term) => holds(l, term.text))
    if (lowered.length > 1 && held.every((how) => how !== null)) {
        return held.every((how) => how === 'start') ? EVERY_WORD_AT_STARTS_SCORE : EVERY_WORD_SCORE
    }
    const words = l.match(WORD_RUN) ?? []
    const matched = lowered.every(
        (term, i) => held[i] !== null || (!term.phrase && ONLY_WORD_CHARACTERS.test(term.text) && startsOfWords(words, term.text)),
    )
    return matched ? INITIALS_SCORE : null
}

/**
 * `matches` without the ones found only by the starts of words whenever any other match holds the
 * typed text (a prefix, a word start, a substring, or every word in another order). The starts of
 * words are a fallback for a query that nothing holds, such as `qm` for Quantum Mechanics; listed
 * beside real matches they read as noise. `score` gives a match's own {@link matchScore}, before
 * any tier boost. An empty query scores 0 everywhere, so nothing is dropped, and a row with no
 * score of its own (a create row) can be given 0 to be kept and to keep nothing.
 */
export function strongerMatchesOnly<T>(matches: readonly T[], score: (match: T) => number): T[] {
    const anyStronger = matches.some((match) => score(match) > INITIALS_SCORE)
    return anyStronger ? matches.filter((match) => score(match) !== INITIALS_SCORE) : [...matches]
}

/**
 * Rendered rows are CAPPED: the popover builds real DOM (row + inline SVG icon) for every
 * item on every keystroke, and an empty query over a 2,432-concept graph produced 2,432
 * rows — seconds of blocked main thread that read as "typing `[[` hangs the editor"
 * (live, 2026-07-29). Ranking already puts the best matches first, and typing narrows;
 * nobody scrolls thousands of rows.
 */
export const MAX_COMPLETION_ROWS = 40

/**
 * The popover rows for a typed `query`, filtered and ranked: matching candidates
 * (match quality first, tier as the tie-break, display name as the final key),
 * then a synthesised "New concept" row — always last — when the query is
 * non-empty and names no existing candidate. Pure; the hand-rolled popover renders
 * this list verbatim, so it is capped at {@link MAX_COMPLETION_ROWS}.
 */
export function rankWikilinkCompletions(
    candidates: readonly ConceptCandidate[],
    query: string,
): WikilinkCompletion[] {
    const scored: { row: WikilinkCompletion; base: number; score: number; display: string }[] = []
    for (const c of candidates) {
        const base = matchScore(c.display, query)
        if (base === null) continue
        scored.push({
            row: {
                label: c.display,
                detail: c.kind === 'alias' ? `→ ${c.canonical}` : KIND_DETAIL[c.kind],
                kind: c.kind,
                insert: `${c.display}]]`,
            },
            base,
            score: base + TIER_BOOST[c.kind],
            display: c.display,
        })
    }
    const kept = strongerMatchesOnly(scored, (s) => s.base)
    kept.sort((a, b) => b.score - a.score || a.display.localeCompare(b.display))
    const rows = kept.slice(0, MAX_COMPLETION_ROWS).map((s) => s.row)

    const trimmed = query.trim()
    if (trimmed.length > 0 && !candidates.some((c) => c.key === conceptKey(trimmed))) {
        rows.push({ label: query, detail: 'New concept', kind: 'create', insert: `${query}]]` })
    }
    return rows
}
