/**
 * Turning what a user typed into an FTS5 `MATCH` expression — and turning what comes back
 * into renderable segments.
 *
 * Pure, so it unit-tests without a database.
 *
 * The governing rule: **user input never reaches the FTS parser as syntax.** FTS5 has its own
 * grammar (`"` `*` `-` `^` `:` `AND` `OR` `NOT` `NEAR`), so `C++`, `don't` and `orphan - asset`
 * would be a syntax error or, worse, a silent negation. In a live-as-you-type box a parse
 * error is not an edge case — it is the normal state halfway through typing a query. So we
 * tokenize ourselves and quote every term.
 *
 * The syntax Search reads is its own: a [[Property Filter]] (`public:true`, ADR 0107), which
 * `parseSearchQuery` takes out of the input before the remaining words reach FTS5 the same way, and
 * a minus word (`-kitchen`, `-"seed tray"`), which `buildFtsMatch` writes as FTS5's `NOT` around a
 * quoted term of its own.
 */

/** Below this a query is not specific enough to be worth a round trip. Counts TYPED
 * characters, not tokenized ones: `C++` is three characters a user deliberately typed, and
 * telling them it is too short would be nonsense. */
export const MIN_TEXT_QUERY_LENGTH = 2

/**
 * A final term shorter than this is matched EXACTLY rather than as a prefix.
 *
 * This, not the length gate, is what stops a query matching most of the graph: `c*` matches
 * every word beginning with c, while `c` matches only a standalone `c` token — which is
 * exactly what someone searching `C++` meant.
 */
const MIN_PREFIX_LENGTH = 2

/**
 * Characters FTS5's `snippet()` wraps matches in. Control characters, because they cannot
 * occur in markdown anyone types — a printable sentinel could appear in a note and would then
 * be rendered as a highlight that is not one.
 */
export const MATCH_OPEN = '\u0002'
export const MATCH_CLOSE = '\u0003'

/** One run of snippet text, flagged as matched or not. Rendered as a text node or a `<mark>`. */
export interface SearchSegment {
    text: string
    match: boolean
}

interface ParsedTerm {
    text: string
    /** A `"quoted phrase"` is taken literally and never gets a prefix `*`. */
    phrase: boolean
    /** Typed after a minus: a block holding it is left out. Present only when true. */
    negated?: true
}

/** One whitespace-separated piece of a query, as typed: a run, or a `"quoted phrase"`, after a minus or not. */
export interface QueryToken {
    /** The text, without its quote marks or its minus. */
    text: string
    phrase: boolean
    /** Typed straight after a minus that starts a token: what it holds is left out. */
    negated: boolean
}

/**
 * The curly double quote marks a keyboard may type for `"`: “ and ” from smart punctuation (on by
 * default on iOS), „ and ‟ from keyboards that open a quote low. Each is one UTF-16 unit, like `"`,
 * so folding them keeps every position in the input where it was.
 */
const CURLY_QUOTE_MARKS = /[\u201C\u201D\u201E\u201F]/g

/** `input` with every curly double quote mark read as `"`, so a phone's quotes mean what a desktop's do. */
export function foldQuoteMarks(input: string): string {
    return input.replace(CURLY_QUOTE_MARKS, '"')
}

/**
 * Whether the `-` at `index` starts a minus word: it starts a whitespace-separated token and has
 * something after it. A minus inside a word (`seed-tray`) or standing alone is punctuation.
 */
function startsMinusWord(input: string, index: number): boolean {
    if (input[index] !== '-' || index + 1 >= input.length || /\s/.test(input[index + 1])) return false
    return index === 0 || /\s/.test(input[index - 1])
}

/** The token that starts at `index`, and where the next one may begin. */
function readToken(input: string, index: number): { text: string; phrase: boolean; end: number } {
    if (input[index] === '"') {
        // An unclosed quote runs to the end, so a query stays valid while it is being typed.
        const close = input.indexOf('"', index + 1)
        const end = close === -1 ? input.length : close + 1
        return { text: input.slice(index + 1, close === -1 ? input.length : close), phrase: true, end }
    }
    let end = index
    while (end < input.length && !/\s/.test(input[end]) && input[end] !== '"') end++
    return { text: input.slice(index, end), phrase: false, end }
}

/**
 * Split input into the pieces [[Search]] reads: `"quoted phrases"` whole, everything else runs
 * between whitespace and quotes, each marked when a minus starts it (`-kitchen`, `-"seed tray"`).
 * Text matching and name matching both read a query from these, so they agree on what a quote and
 * a minus mean. A curly quote mark (“ ” „) counts as `"`.
 */
export function queryTokens(typed: string): QueryToken[] {
    const input = foldQuoteMarks(typed)
    const tokens: QueryToken[] = []
    let index = 0
    while (index < input.length) {
        if (/\s/.test(input[index])) {
            index++
            continue
        }
        const negated = startsMinusWord(input, index)
        const token = readToken(input, negated ? index + 1 : index)
        tokens.push({ text: token.text, phrase: token.phrase, negated })
        index = token.end
    }
    return tokens
}

/**
 * Split input into terms: `"quoted phrases"` survive whole, everything else is words, and all
 * punctuation is discarded. An unclosed quote is treated as if closed at the end, so a query
 * stays valid while the user is still typing it.
 *
 * A word or a phrase after a minus that starts a token (`-kitchen`, `-"seed tray"`) is marked as
 * left out. Words joined by punctuation after it (`-seed-tray`) are one phrase, as they are written
 * in a note. A minus inside a word or standing alone is punctuation like any other.
 */
export function parseSearchTerms(input: string): ParsedTerm[] {
    return queryTokens(input).flatMap((token): ParsedTerm[] => {
        const words = wordsIn(token.text)
        if (words.length === 0) return []
        if (token.negated) return [{ text: words.join(' '), phrase: token.phrase || words.length > 1, negated: true }]
        if (token.phrase) return [{ text: words.join(' '), phrase: true }]
        return words.map((text) => ({ text, phrase: false }))
    })
}

/**
 * The words in a run of text, as `unicode61` would tokenize them: letters and digits, with
 * everything else acting as a separator. Keeping this in step with the tokenizer is what makes
 * `[[Physics]]` findable by typing `physics` — the brackets are separators on both sides.
 */
function wordsIn(text: string): string[] {
    return text.match(/[\p{L}\p{N}]+/gu) ?? []
}

/**
 * The `MATCH` expression for `input`, or `null` when there is nothing to search for.
 *
 * Terms are ANDed (FTS5's default), each one quoted so its content can never be read as
 * syntax. The LAST term gets a prefix `*` unless it was a quoted phrase, which is what makes
 * results narrow as you type: `orph` finds *orphaned* before you have finished the word.
 */
export function buildFtsMatch(input: string): string | null {
    const terms = parseSearchTerms(input)
    const wanted = terms.filter((term) => !term.negated)
    if (wanted.length === 0) return null
    const quote = (term: ParsedTerm) => `"${term.text.replace(/"/g, '""')}"`
    const positive = wanted
        .map((term) => {
            // The last term TYPED, not the last one wanted: after a minus word nothing is half typed.
            const isLast = term === terms[terms.length - 1]
            const prefixable = !term.phrase && term.text.length >= MIN_PREFIX_LENGTH
            return isLast && prefixable ? `${quote(term)}*` : quote(term)
        })
        .join(' ')
    const leftOut = terms.filter((term) => term.negated)
    if (leftOut.length === 0) return positive
    // A minus term is matched whole, never as a prefix: -gar leaves out gar, not garden.
    return `(${positive})${leftOut.map((term) => ` NOT ${quote(term)}`).join('')}`
}

/** True when a query is worth sending to the text index at all. */
export function isSearchableTextQuery(input: string): boolean {
    if (!parseSearchTerms(input).some((term) => !term.negated)) return false
    return input.trim().length >= MIN_TEXT_QUERY_LENGTH
}

/** True when a query is only minus words: it leaves things out of nothing, so it cannot search. */
export function onlyLeavesOut(input: string): boolean {
    const terms = parseSearchTerms(input)
    return terms.length > 0 && terms.every((term) => term.negated)
}

/**
 * Split a `snippet()` result on its sentinels into renderable segments.
 *
 * Returned as data, never as HTML: the text is the user's own notes, and this is the one
 * place in Search where an injection would land.
 */
export function snippetSegments(snippet: string): SearchSegment[] {
    const segments: SearchSegment[] = []
    let rest = snippet
    while (rest.length > 0) {
        const open = rest.indexOf(MATCH_OPEN)
        if (open === -1) {
            segments.push({ text: rest, match: false })
            break
        }
        if (open > 0) segments.push({ text: rest.slice(0, open), match: false })
        const close = rest.indexOf(MATCH_CLOSE, open + 1)
        if (close === -1) {
            // Unbalanced (a truncated snippet): keep the remainder as plain text rather than
            // dropping it — showing the words matters more than showing them highlighted.
            segments.push({ text: rest.slice(open + 1), match: false })
            break
        }
        segments.push({ text: rest.slice(open + 1, close), match: true })
        rest = rest.slice(close + 1)
    }
    return segments.filter((s) => s.text !== '')
}

// ── Property Filters (ADR 0107) ─────────────────────────────────────────────

/** One [[Property Filter]] as typed: `key:value`, `-key:value`, `key:*` or `key:prefix*`. */
export interface PropertyFilter {
    /** The key as typed: its spelling is what the chip shows. Matched ignoring case. */
    key: string
    /** The value, or null for `key:*` (the key is set, whatever its value). */
    value: string | null
    /** `key:va*`: the value starts with `value`. */
    prefix: boolean
    /** `-key:value`: the document must NOT carry it. */
    negated: boolean
}

/** A filter and where it sits in the input, so the chip for it can take it back out. */
export interface PropertyFilterTerm {
    filter: PropertyFilter
    from: number
    to: number
}

export interface ParsedSearchQuery {
    /** The input with every filter term removed: what name and text matching see. */
    words: string
    filters: PropertyFilter[]
    terms: PropertyFilterTerm[]
}

/** Letters, digits, `_`, `.` and `-`: a key a person can type, dot paths included. */
export const PROPERTY_KEY_PATTERN = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u

/** One whitespace-separated term of the input, and where it sits. */
export interface SearchToken {
    text: string
    from: number
    to: number
}

/**
 * Whitespace-separated tokens. A quote opens a run that spaces do not end, whether it starts the
 * token (`"a phrase"`) or follows a key (`status:"in progress"`); an unclosed one runs to the end.
 */
export function searchTokens(typed: string): SearchToken[] {
    // Folded, so `status:“in progress”` reads as `status:"in progress"` at the same positions.
    const input = foldQuoteMarks(typed)
    const out: SearchToken[] = []
    let index = 0
    while (index < input.length) {
        if (/\s/.test(input[index])) {
            index++
            continue
        }
        const from = index
        while (index < input.length && !/\s/.test(input[index])) {
            if (input[index] === '"') {
                const close = input.indexOf('"', index + 1)
                index = close === -1 ? input.length : close + 1
                continue
            }
            index++
        }
        out.push({ text: input.slice(from, index), from, to: index })
    }
    return out
}

/**
 * The filters in `input`, and the words left for name and text matching.
 *
 * A term is a filter only when its key is one at least one searchable document carries
 * (`knownKeys`, lower-cased): anything else shaped like `x:y` stays words, which keeps a URL, a
 * time or `note:` in prose as text. A fully quoted term is always words. A known key with no
 * value yet (`status:` mid-typing) is dropped from both, so the key is never searched as a word
 * a moment before the value arrives.
 */
export function parseSearchQuery(input: string, knownKeys: ReadonlySet<string>): ParsedSearchQuery {
    const filters: PropertyFilter[] = []
    const terms: PropertyFilterTerm[] = []
    const cut: { from: number; to: number }[] = []
    if (knownKeys.size > 0) {
        for (const token of searchTokens(input)) {
            if (token.text.startsWith('"')) continue
            const colon = token.text.indexOf(':')
            if (colon <= 0) continue
            const negated = token.text.startsWith('-')
            const key = token.text.slice(negated ? 1 : 0, colon)
            if (!PROPERTY_KEY_PATTERN.test(key) || !knownKeys.has(key.toLowerCase())) continue
            const filter = filterValue(key, token.text.slice(colon + 1), negated)
            cut.push({ from: token.from, to: token.to })
            if (filter === null) continue
            filters.push(filter)
            terms.push({ filter, from: token.from, to: token.to })
        }
    }
    return { words: withoutRanges(input, cut), filters, terms }
}

/**
 * The filter for a value as typed, or null when there is no value yet.
 *
 * The value is trimmed. A token only holds whitespace after a quote, and an unclosed one runs to
 * the end of the input (`status:done" ` while typing), so without this the value would carry the
 * input's trailing whitespace, and lose it when taking another filter out trimmed the input.
 */
function filterValue(key: string, typed: string, negated: boolean): PropertyFilter | null {
    const raw = typed.trim()
    if (raw === '*') return { key, value: null, prefix: false, negated }
    if (raw.startsWith('"')) {
        const close = raw.indexOf('"', 1)
        const value = (close === -1 ? raw.slice(1) : raw.slice(1, close)).trim()
        return value === '' ? null : { key, value, prefix: false, negated }
    }
    if (raw.length > 1 && raw.endsWith('*')) return { key, value: raw.slice(0, -1).trimEnd(), prefix: true, negated }
    return raw === '' ? null : { key, value: raw, prefix: false, negated }
}

/** `input` with the ranges removed and the gaps they leave closed to single spaces. */
function withoutRanges(input: string, ranges: readonly { from: number; to: number }[]): string {
    if (ranges.length === 0) return input
    const parts: string[] = []
    let at = 0
    for (const range of ranges) {
        parts.push(input.slice(at, range.from))
        at = range.to
    }
    parts.push(input.slice(at))
    return parts
        .map((part) => part.trim())
        .filter((part) => part !== '')
        .join(' ')
}

/** The input with one filter term taken out: what a chip's × leaves in the box. */
export function removeSearchTerm(input: string, term: Pick<PropertyFilterTerm, 'from' | 'to'>): string {
    return withoutRanges(input, [term])
}

/** The chip text for a filter: `public = true`, `not status = done`, `status is set`. */
export function describePropertyFilter(filter: PropertyFilter): string {
    if (filter.value === null) return `${filter.key} ${filter.negated ? 'is not set' : 'is set'}`
    const test = filter.prefix ? `${filter.key} starts with ${filter.value}` : `${filter.key} = ${filter.value}`
    return filter.negated ? `not ${test}` : test
}
