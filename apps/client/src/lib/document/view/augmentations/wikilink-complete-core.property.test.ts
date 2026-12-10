import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { ConceptCandidate } from '../../index-db'
import { INITIALS_SCORE, matchScore, MAX_COMPLETION_ROWS, rankWikilinkCompletions } from './wikilink-complete-core'

/**
 * Wikilink completion lists the names that hold what was typed, best first. For any graph and any
 * query: a name matched only by its letters in order is never listed beside a name that holds the
 * typed text; every name the query starts is listed before every name that only holds it further
 * in; and the rows do not depend on the order the index listed the names in.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

/** Words that spell one another's letters in order (gift card ⊃ g..a..r..d) as well as holding them. */
const WORDS = ['garden', 'gift', 'card', 'cigar', 'kitchen', 'beans', 'bed', 'ants', 'shed', 'notes', '2026', 'é']
const SEPARATORS = [' ', '-', '/', '']

const name = fc
    .tuple(fc.array(fc.tuple(fc.constantFrom(...WORDS), fc.constantFrom(...SEPARATORS)), { minLength: 1, maxLength: 3 }), fc.boolean())
    .map(([parts, title]) => {
        const text = parts.map(([word, sep], i) => (i === 0 ? '' : sep) + word).join('')
        return title ? text[0].toUpperCase() + text.slice(1) : text
    })

const KINDS = ['page', 'journal', 'alias', 'pageless'] as const

const candidates = fc.uniqueArray(fc.tuple(name, fc.constantFrom(...KINDS)), { maxLength: 25, selector: ([n]) => n.toLowerCase() }).map((list) =>
    list.map(([display, kind]): ConceptCandidate => ({ display, key: display.toLowerCase(), kind, ...(kind === 'alias' ? { canonical: 'Garden' } : {}) })),
)

/** Queries that start, hold, or only spell names, and some that match nothing. */
const query = fc.oneof(name, fc.constantFrom('', 'gar', 'gard', 'gdn', 'bens', 'ns', 'card', 'n', 'zz', 'Garden'))

const found = (rows: ReturnType<typeof rankWikilinkCompletions>) => rows.filter((row) => row.kind !== 'create')

describe('wikilink completion', () => {
    it('never lists a letters-in-order match beside a name that holds the typed text', () => {
        fc.assert(
            fc.property(candidates, query, (list, typed) => {
                const scores = found(rankWikilinkCompletions(list, typed)).map((row) => matchScore(row.label, typed)!)
                if (scores.some((s) => s > INITIALS_SCORE)) expect(scores).not.toContain(INITIALS_SCORE)
                // And when a name holds the typed text, one is listed: dropping never empties the list.
                const anyHolds = list.some((c) => (matchScore(c.display, typed) ?? 0) > INITIALS_SCORE)
                if (anyHolds) expect(scores.length).toBeGreaterThan(0)
            }),
            fuzz(500),
        )
    })

    it('lists every name the query starts before any name that holds it further in', () => {
        fc.assert(
            fc.property(candidates, query, (list, typed) => {
                const q = typed.toLowerCase()
                if (q === '') return
                const labels = found(rankWikilinkCompletions(list, typed)).map((row) => row.label.toLowerCase())
                const lastStart = labels.reduce((at, label, i) => (label.startsWith(q) ? i : at), -1)
                const firstInside = labels.findIndex((label) => !label.startsWith(q) && label.includes(q))
                if (firstInside !== -1) expect(lastStart).toBeLessThan(firstInside)
                // Nothing the query starts is left out while a row that merely holds it is shown.
                const starts = list.filter((c) => c.display.toLowerCase().startsWith(q)).length
                if (firstInside !== -1) expect(labels.filter((label) => label.startsWith(q)).length).toBe(Math.min(starts, MAX_COMPLETION_ROWS))
            }),
            fuzz(500),
        )
    })

    it('gives the same rows whatever order the index listed the names in', () => {
        fc.assert(
            fc.property(candidates, query, fc.func(fc.integer()), (list, typed, order) => {
                const shuffled = [...list].sort((a, b) => order(a.display) - order(b.display))
                expect(rankWikilinkCompletions(shuffled, typed)).toEqual(rankWikilinkCompletions(list, typed))
            }),
            fuzz(500),
        )
    })
})

/**
 * The matcher on its own. A query nothing holds matches only by the starts of words: each run of
 * its letters begins a later word of the name. Checked against a regular expression that says the
 * same thing another way: the query's first letter after a space, and each next letter either
 * straight after the one before (the same word) or after a later space (the start of a later word).
 */
function byStartsOfWords(label: string, typed: string): boolean {
    const words = ' ' + (label.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')
    const letters = [...typed.toLowerCase()].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const pattern = ' ' + letters[0] + letters.slice(1).map((c) => `(?:.* )?${c}`).join('')
    return new RegExp(pattern, 'u').test(words)
}

/** Queries of a run of letters: starts of the WORDS run together, or letters picked at random. */
const letters = fc.oneof(
    fc.array(fc.tuple(fc.constantFrom(...WORDS.filter((w) => /^[a-z]+$/.test(w))), fc.integer({ min: 1, max: 4 })), { minLength: 1, maxLength: 3 }).map((parts) =>
        parts.map(([word, n]) => word.slice(0, n)).join(''),
    ),
    fc.stringMatching(/^[abcdegiknorst]{1,5}$/),
)

describe('the name matcher', () => {
    it('matches a run of letters nothing holds only where its runs start later and later words', () => {
        fc.assert(
            fc.property(name, letters, (label, typed) => {
                const score = matchScore(label, typed)
                if (label.toLowerCase().includes(typed)) {
                    expect(score!).toBeGreaterThan(INITIALS_SCORE)
                    return
                }
                expect(score === INITIALS_SCORE).toBe(byStartsOfWords(label, typed))
                if (score !== null) expect(score).toBe(INITIALS_SCORE)
            }),
            fuzz(1000),
        )
    })

    it('never lets the order of the words typed change whether a name matches', () => {
        fc.assert(
            fc.property(name, fc.array(fc.oneof(letters, fc.constantFrom(...WORDS)), { minLength: 2, maxLength: 4 }), fc.func(fc.integer()), (label, words, order) => {
                const shuffled = [...words].sort((a, b) => order(a) - order(b))
                expect(matchScore(label, shuffled.join(' ')) === null).toBe(matchScore(label, words.join(' ')) === null)
            }),
            fuzz(1000),
        )
    })

    it('finds a name by the starts of its words, typed as several words in any order', () => {
        // Each typed word is the start of one of the name's words, or the starts of two words that
        // follow one another (`gica` for Gift Card), and the typed words come in any order.
        const typedFor = name.chain((label) => {
            const words = label.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
            const piece = fc.tuple(fc.nat({ max: words.length - 1 }), fc.integer({ min: 1, max: 3 }), fc.integer({ min: 1, max: 3 }), fc.boolean()).map(([at, a, b, two]) =>
                two && at + 1 < words.length ? words[at].slice(0, a) + words[at + 1].slice(0, b) : words[at].slice(0, a),
            )
            return fc.tuple(fc.constant(label), fc.array(piece, { minLength: 1, maxLength: 3 }))
        })
        fc.assert(
            fc.property(typedFor, ([label, pieces]) => {
                expect(matchScore(label, pieces.join(' '))).not.toBeNull()
                expect(matchScore(label, [...pieces].reverse().join(' '))).not.toBeNull()
            }),
            fuzz(1000),
        )
    })
})
