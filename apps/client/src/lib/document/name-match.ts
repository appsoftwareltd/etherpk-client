/**
 * Name matching: ranking the [[Document]]s, [[Alias]]es and [[Pageless Concept]]s whose names
 * match a typed fragment. [[Search]]'s names group renders the rows verbatim, the same way the
 * wikilink completion popover renders `rankWikilinkCompletions`, and the Tasks View's
 * [[Name Filter]] and the Library match with `nameMatchKey`.
 *
 * Pure, so it unit-tests without a DOM. It reuses the shared matcher (`matchTermsScore`) rather
 * than growing a second ranker - exact › prefix › word start › substring › every word in any order
 * › the starts of words is already the app's answer to "how well does this match", and
 * {@link strongerMatchesOnly} leaves out the matches by the starts of words whenever a name holds
 * the typed text. What it adds is **normalisation of the label before scoring**, which is what makes
 * a [[Scoped Concept]] findable by the words a human would type.
 *
 * It began as the Explorer's Quick Find box, which Search replaced (ADR 0139).
 */

import { queryTokens } from './search-query'
import { matchTermsScore, strongerMatchesOnly, type MatchTerm } from './view/augmentations/wikilink-complete-core'
import type { ConceptCandidate } from './index-db'

/** How many rows a ranking returns; beyond this the query is not specific enough to be useful. */
export const NAME_MATCH_LIMIT = 12

/**
 * Fold a concept into the text a human would type for it: wikilink brackets become
 * **spaces**, case is dropped, runs of whitespace collapse.
 *
 * Brackets become spaces rather than nothing so `[[A]][[B]]` reads as `a b`, not `ab`. This
 * is the whole reason scoped concepts are usable here: `"Test [[Document]]"` scores 50
 * against `"test document"` raw (a bare subsequence, ranked below everything) and 400
 * normalised (an exact match).
 */
export function nameMatchKey(concept: string): string {
    return concept
        .replace(/\[\[|\]\]/g, ' ')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim()
}

/** What a typed query asks of names: [[Search]]'s quote marks and minus words, read as names read them. */
export interface NameQuery {
    /** The query without quote marks or minus words, folded by {@link nameMatchKey}: what a name is compared with whole. */
    key: string
    /** The name a New page row offers: as typed, without quote marks or minus words, spaces collapsed. */
    name: string
    /** The words, and the quoted phrases a name must hold as typed, folded. */
    terms: MatchTerm[]
    /** Words and phrases typed after a minus, folded: a name holding one as whole words is left out. */
    excluded: string[]
}

/**
 * Read a query the way [[Search]] reads one, for names. `"a phrase"` is matched as typed, together
 * and in order, and its quote marks are never part of a name; an unclosed quote runs to the end, as
 * while typing. A word or a quoted phrase straight after a minus (`-garden`, `-"seed tray"`) leaves
 * out the names that hold it. A minus standing alone, or inside a word (`Seed-Garden`), is text.
 */
export function parseNameQuery(query: string): NameQuery {
    const terms: MatchTerm[] = []
    const excluded: string[] = []
    const typed: string[] = []
    for (const token of queryTokens(query)) {
        const folded = nameMatchKey(token.text)
        if (folded === '') continue
        if (token.negated) {
            excluded.push(folded)
            continue
        }
        typed.push(token.text.trim())
        // A word with links in it (`notes[[gift]]`) folds to two words, matched one by one as typed words are.
        if (token.phrase) terms.push({ text: folded, phrase: true })
        else for (const word of folded.split(' ')) terms.push({ text: word, phrase: false })
    }
    const name = typed.join(' ').replace(/\s+/g, ' ').trim()
    return { key: nameMatchKey(name), name, terms, excluded }
}

/** Whether `key` holds `words` as whole words: not as the start or the end of a longer word. */
export function holdsWholeWords(key: string, words: string): boolean {
    const isWord = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}]/u.test(char)
    for (let at = key.indexOf(words); at !== -1; at = key.indexOf(words, at + 1)) {
        if (!isWord(key[at - 1]) && !isWord(key[at + words.length])) return true
    }
    return false
}

/** The match score of a name for a parsed query, or null when it does not match or holds a minus word. */
export function nameQueryScore(name: string, query: NameQuery): number | null {
    const key = nameMatchKey(name)
    if (query.excluded.some((words) => holdsWholeWords(key, words))) return null
    return matchTermsScore(key, query.key, query.terms)
}

/** `file` is one of the graph's files, which [[Search]] lists after the documents: never a row {@link rankNames} makes. */
export type NameMatchRowKind = 'page' | 'journal' | 'alias' | 'pageless' | 'draft' | 'file'

export interface NameMatchRow {
    /** What the row shows - the concept as authored, or the typed text for a `draft` row. */
    label: string
    /** The concept to open. For an alias this is the CANONICAL document, not the alias. */
    target: string
    /** Secondary text: `→ Canonical` for an alias, the kind otherwise. */
    detail: string
    kind: NameMatchRowKind
    /**
     * How well the name matched (`matchTermsScore`), so the documents and the files of one names
     * group can be held to one rule ({@link strongerMatchesOnly}). Absent on the `draft` row.
     */
    score?: number
    /**
     * The document the row opens is a [[Protected Document]], so the row wears a padlock. The
     * index's flag, passed through untouched (`ConceptCandidate.protected`): present only when
     * true, and silent about whether the key is currently held.
     */
    protected?: true
}

const KIND_DETAIL: Record<'page' | 'journal' | 'alias', string> = {
    page: 'Page',
    journal: 'Journal',
    alias: '',
}

/**
 * Rank order between kinds at an EQUAL match score. Higher wins.
 *
 * Score comes first, so an exact-name [[Pageless Concept]] still beats a fuzzy page match -
 * you typed the thing's name. This only settles genuine ties, where something that already
 * has content is the better guess than something that does not.
 */
const KIND_RANK: Record<Exclude<NameMatchRowKind, 'draft' | 'file'>, number> = {
    page: 3,
    journal: 3,
    alias: 2,
    pageless: 1,
}

/** `4 references` — the detail that distinguishes a pageless row from the draft row below it. */
function referencesDetail(references: number | undefined): string {
    const n = references ?? 0
    return n === 1 ? '1 reference' : `${n} references`
}

/** The row a matching candidate makes. */
function nameRow(candidate: ConceptCandidate, score: number): NameMatchRow {
    const isAlias = candidate.kind === 'alias'
    return {
        label: candidate.display,
        // An alias opens the document it names, not a document called by the alias.
        // A pageless concept opens under its own (majority-cased) display, which is
        // the name its page will take when the Draft promotes.
        target: isAlias ? (candidate.canonical ?? candidate.display) : candidate.display,
        detail: isAlias
            ? `→ ${candidate.canonical ?? ''}`
            : candidate.kind === 'pageless'
              ? referencesDetail(candidate.references)
              : KIND_DETAIL[candidate.kind],
        kind: candidate.kind,
        score,
        ...(candidate.protected ? { protected: true } : {}),
    }
}

/**
 * Rank candidates for `query`, most relevant first, capped at {@link NAME_MATCH_LIMIT}.
 *
 * Matches pages, journals, [[Alias]]es and [[Pageless Concept]]s. A pageless row is offered
 * because it now has somewhere to go - a [[Draft]] (ADR 0050) - and it carries its reference
 * count, which is the one thing the draft row below can never show. That count is what makes
 * the two distinguishable, and it is why they were previously excluded.
 *
 * An empty query yields nothing: listing the whole graph is what the [[Library]] is for.
 *
 * A `draft` row is appended - always last - when the query names no existing candidate, so
 * an unmatched name can be opened as a Draft. It writes nothing, which is what makes a typo
 * here free rather than something rename has to clean up afterwards.
 */
export function rankNames(candidates: readonly ConceptCandidate[], query: string): NameMatchRow[] {
    const parsed = parseNameQuery(query)
    if (parsed.key === '') return []

    const scored: { row: NameMatchRow; score: number; rank: number; label: string }[] = []
    let exists = false
    for (const candidate of candidates) {
        if (nameMatchKey(candidate.display) === parsed.key) exists = true
        const score = nameQueryScore(candidate.display, parsed)
        if (score === null) continue
        scored.push({ row: nameRow(candidate, score), score, rank: KIND_RANK[candidate.kind], label: candidate.display })
    }
    const kept = strongerMatchesOnly(scored, (s) => s.score)
    kept.sort(
        (a, b) => b.score - a.score || b.rank - a.rank || a.label.localeCompare(b.label),
    )

    const rows = kept.slice(0, NAME_MATCH_LIMIT).map((s) => s.row)

    // Compared on the normalised key, so typing "test document" does not offer a draft when
    // "Test [[Document]]" already exists.
    //
    // Pageless concepts now count as existing. They are rows in their own right, and a draft
    // row underneath would lead to exactly the same Draft while showing less about it.
    // The name as typed, without quote marks or minus words: a quote mark is never part of a name.
    if (!exists) {
        rows.push({ label: parsed.name, target: parsed.name, detail: 'New page', kind: 'draft' })
    }
    return rows
}

/** How many names a [[Name Filter]] offers: enough to choose from without listing the whole graph. */
export const NAME_FILTER_LIMIT = 8

/**
 * The names a [[Name Filter]] offers for `query`, best match first, capped at `limit`: the
 * [[Tasks View]]'s box and the Graph Kanban's concept box. The same matching as {@link rankNames},
 * ties falling to the name A–Z, but no New page row and no rows of its own: choosing a name here
 * asks about its tasks, never opens it, so the candidate itself is what the filter applies.
 * [[Pageless Concept]]s are offered too, since a wikilink is enough to give a concept tasks.
 */
export function rankNameFilter(candidates: readonly ConceptCandidate[], query: string, limit = NAME_FILTER_LIMIT): ConceptCandidate[] {
    const parsed = parseNameQuery(query)
    if (parsed.key === '') return []
    const matches = candidates
        .map((candidate) => ({ candidate, score: nameQueryScore(candidate.display, parsed) }))
        .filter((m): m is { candidate: ConceptCandidate; score: number } => m.score !== null)
    return strongerMatchesOnly(matches, (m) => m.score)
        .sort((a, b) => b.score - a.score || a.candidate.display.localeCompare(b.candidate.display))
        .slice(0, limit)
        .map((m) => m.candidate)
}

/** What a Name Filter's offer says beside the name: `page`, `journal`, `alias of Garden` or `no page yet`. */
export function nameFilterDetail(candidate: ConceptCandidate): string {
    if (candidate.kind === 'alias') return `alias of ${candidate.canonical ?? ''}`
    return candidate.kind === 'pageless' ? 'no page yet' : candidate.kind
}
