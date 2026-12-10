import { describe, expect, it } from 'vitest'

import {
    buildFtsMatch,
    describePropertyFilter,
    isSearchableTextQuery,
    MATCH_CLOSE,
    MATCH_OPEN,
    onlyLeavesOut,
    parseSearchQuery,
    parseSearchTerms,
    removeSearchTerm,
    snippetSegments,
} from './search-query'

/**
 * The rule under test throughout: user input never reaches FTS5's parser as syntax. Every
 * case below is something that would be a syntax error, or worse a silent negation, if the
 * typed text were handed to `MATCH` directly.
 */

describe('parseSearchTerms', () => {
    it('splits on whitespace and discards punctuation', () => {
        expect(parseSearchTerms('orphaned assets')).toEqual([
            { text: 'orphaned', phrase: false },
            { text: 'assets', phrase: false },
        ])
    })

    it('keeps a quoted phrase whole', () => {
        expect(parseSearchTerms('"quantum mechanics" notes')).toEqual([
            { text: 'quantum mechanics', phrase: true },
            { text: 'notes', phrase: false },
        ])
    })

    it('treats an unclosed quote as closed at the end, so typing stays valid', () => {
        expect(parseSearchTerms('"quantum mech')).toEqual([{ text: 'quantum mech', phrase: true }])
    })

    it('reads wikilink brackets as separators, exactly as unicode61 does', () => {
        // Which is why searching `physics` finds it whether written as prose or `[[Physics]]`.
        expect(parseSearchTerms('[[Physics]]')).toEqual([{ text: 'Physics', phrase: false }])
    })

    it('marks a word or phrase straight after a minus as left out', () => {
        expect(parseSearchTerms('water -kitchen -"seed tray"')).toEqual([
            { text: 'water', phrase: false },
            { text: 'kitchen', phrase: false, negated: true },
            { text: 'seed tray', phrase: true, negated: true },
        ])
        // Inside a word, or standing alone, a minus is punctuation.
        expect(parseSearchTerms('seed-tray - shed')).toEqual([
            { text: 'seed', phrase: false },
            { text: 'tray', phrase: false },
            { text: 'shed', phrase: false },
        ])
    })

    it('reads the curly quote marks a phone types as quote marks', () => {
        // Smart punctuation, on by default on iOS, turns " into “ and ”, and some keyboards type „.
        expect(parseSearchTerms('“quantum mechanics” notes')).toEqual(parseSearchTerms('"quantum mechanics" notes'))
        expect(parseSearchTerms('„seed tray“ -“shed door”')).toEqual(parseSearchTerms('"seed tray" -"shed door"'))
        expect(buildFtsMatch('-“seed tray” water')).toBe(buildFtsMatch('-"seed tray" water'))
    })

    it('yields nothing for punctuation alone', () => {
        expect(parseSearchTerms('--- !!! ***')).toEqual([])
        expect(parseSearchTerms('   ')).toEqual([])
    })
})

describe('buildFtsMatch', () => {
    it('quotes every term and prefixes the last one', () => {
        expect(buildFtsMatch('orphaned ass')).toBe('"orphaned" "ass"*')
    })

    it('does not prefix a trailing quoted phrase', () => {
        expect(buildFtsMatch('notes "quantum mechanics"')).toBe('"notes" "quantum mechanics"')
    })

    it('survives input that is FTS5 syntax', () => {
        // Each of these is an error or a silent negation if passed through unquoted.
        // A one-character final term is matched EXACTLY, not as a prefix: `c*` would match
        // every word starting with c, while `c` matches what someone typing C++ meant.
        expect(buildFtsMatch('C++')).toBe('"C"')
        expect(buildFtsMatch("don't")).toBe('"don" "t"')
        // A minus with a space after it is punctuation, not a minus word.
        expect(buildFtsMatch('orphan - asset')).toBe('"orphan" "asset"*')
        expect(buildFtsMatch('NOT NEAR OR')).toBe('"NOT" "NEAR" "OR"*')
        expect(buildFtsMatch('a * b')).toBe('"a" "b"')
    })

    it('leaves out the blocks holding a word or phrase typed after a minus', () => {
        expect(buildFtsMatch('water -kitchen')).toBe('("water") NOT "kitchen"')
        expect(buildFtsMatch('-kitchen water')).toBe('("water"*) NOT "kitchen"')
        expect(buildFtsMatch('water -"seed tray" -shed')).toBe('("water") NOT "seed tray" NOT "shed"')
        // A minus word is never a prefix: -gar leaves out the word gar, not garden.
        expect(buildFtsMatch('beans -gar')).toBe('("beans") NOT "gar"')
        // Words joined by punctuation after a minus are left out together, as a phrase.
        expect(buildFtsMatch('beans -seed-tray')).toBe('("beans") NOT "seed tray"')
    })

    it('is null when only minus words were typed: there is nothing to look for', () => {
        expect(buildFtsMatch('-kitchen')).toBeNull()
        expect(buildFtsMatch('-kitchen -"seed tray"')).toBeNull()
    })

    it('is null when there is nothing to search for', () => {
        expect(buildFtsMatch('')).toBeNull()
        expect(buildFtsMatch('   ')).toBeNull()
        expect(buildFtsMatch('!!!')).toBeNull()
    })
})

describe('isSearchableTextQuery', () => {
    it('counts TYPED characters, so punctuation-heavy queries are not called too short', () => {
        expect(isSearchableTextQuery('a')).toBe(false)
        expect(isSearchableTextQuery('ai')).toBe(true)
        // Three characters the user deliberately typed; only one survives tokenization.
        expect(isSearchableTextQuery('C++')).toBe(true)
        // Nothing searchable at all, however long.
        expect(isSearchableTextQuery('!!!')).toBe(false)
        expect(isSearchableTextQuery('!')).toBe(false)
    })

    it('is false for minus words alone, which onlyLeavesOut names', () => {
        expect(isSearchableTextQuery('-kitchen')).toBe(false)
        expect(onlyLeavesOut('-kitchen')).toBe(true)
        expect(onlyLeavesOut('-kitchen -"seed tray"')).toBe(true)
        expect(onlyLeavesOut('water -kitchen')).toBe(false)
        expect(onlyLeavesOut('')).toBe(false)
        expect(onlyLeavesOut('-')).toBe(false)
    })
})

describe('snippetSegments', () => {
    const wrap = (text: string) => `${MATCH_OPEN}${text}${MATCH_CLOSE}`

    it('splits a snippet into plain and matched runs', () => {
        expect(snippetSegments(`…counts an ${wrap('orphaned')} asset…`)).toEqual([
            { text: '…counts an ', match: false },
            { text: 'orphaned', match: true },
            { text: ' asset…', match: false },
        ])
    })

    it('handles a snippet that is entirely a match, and one with none', () => {
        expect(snippetSegments(wrap('orphan'))).toEqual([{ text: 'orphan', match: true }])
        expect(snippetSegments('nothing here')).toEqual([{ text: 'nothing here', match: false }])
    })

    it('keeps the text of an unbalanced snippet rather than dropping it', () => {
        // A truncated snippet must still show its words, highlighted or not.
        expect(snippetSegments(`start ${MATCH_OPEN}orph`)).toEqual([
            { text: 'start ', match: false },
            { text: 'orph', match: false },
        ])
    })

    it('is empty for an empty snippet', () => {
        expect(snippetSegments('')).toEqual([])
    })
})

describe('parseSearchQuery: Property Filters (ADR 0107)', () => {
    const keys = new Set(['public', 'status', 'publication.id', 'tags', 'date', 'title'])

    it('takes a filter on a key the graph uses out of the words', () => {
        const parsed = parseSearchQuery('public:true meeting', keys)
        expect(parsed.filters).toEqual([{ key: 'public', value: 'true', prefix: false, negated: false }])
        expect(parsed.words).toBe('meeting')
    })

    it('leaves a key no document uses as words, so a URL or a time stays text', () => {
        const parsed = parseSearchQuery('http://example.com at 10:30 note: this', keys)
        expect(parsed.filters).toEqual([])
        expect(parsed.words).toBe('http://example.com at 10:30 note: this')
    })

    it('matches a key ignoring case and keeps the spelling typed', () => {
        expect(parseSearchQuery('Status:Done', keys).filters).toEqual([{ key: 'Status', value: 'Done', prefix: false, negated: false }])
    })

    it('reads a quoted value, a negation, presence, a dot path and a prefix', () => {
        const parsed = parseSearchQuery('status:"in progress" -tags:old public:* publication.id:docs date:2026-09* words', keys)
        expect(parsed.filters).toEqual([
            { key: 'status', value: 'in progress', prefix: false, negated: false },
            { key: 'tags', value: 'old', prefix: false, negated: true },
            { key: 'public', value: null, prefix: false, negated: false },
            { key: 'publication.id', value: 'docs', prefix: false, negated: false },
            { key: 'date', value: '2026-09', prefix: true, negated: false },
        ])
        expect(parsed.words).toBe('words')
    })

    it('keeps a fully quoted term as words', () => {
        const parsed = parseSearchQuery('"status:done" other', keys)
        expect(parsed.filters).toEqual([])
        expect(parsed.words).toBe('"status:done" other')
    })

    it('drops a filter with no value yet, rather than searching its key as a word', () => {
        const parsed = parseSearchQuery('meeting status:', keys)
        expect(parsed.filters).toEqual([])
        expect(parsed.words).toBe('meeting')
    })

    it('reads a value in curly quote marks, and keeps each filter where it was typed', () => {
        const parsed = parseSearchQuery('status:“in progress” water', keys)
        expect(parsed.filters).toEqual([{ key: 'status', value: 'in progress', prefix: false, negated: false }])
        expect(parsed.words).toBe('water')
        expect(parsed.terms[0]).toMatchObject({ from: 0, to: 'status:“in progress”'.length })
        // A fully quoted term stays words, whichever marks quote it.
        expect(parseSearchQuery('“status:done”', keys).filters).toEqual([])
    })

    it('reads an unclosed quoted value to the end, as the words do', () => {
        expect(parseSearchQuery('status:"in prog', keys).filters).toEqual([{ key: 'status', value: 'in prog', prefix: false, negated: false }])
    })

    it('keeps the input’s trailing whitespace out of a value with a stray quote', () => {
        const input = 'Status:"in progress" status:done"\t'
        const { filters, terms } = parseSearchQuery(input, new Set(['status']))
        expect(filters[1]).toEqual({ key: 'status', value: 'done"', prefix: false, negated: false })
        expect(parseSearchQuery(removeSearchTerm(input, terms[0]), new Set(['status'])).filters).toEqual([filters[1]])
    })

    it('records where each filter sits, so a chip can remove it', () => {
        const input = 'alpha public:true beta'
        const { terms } = parseSearchQuery(input, keys)
        expect(terms).toHaveLength(1)
        expect(input.slice(terms[0].from, terms[0].to)).toBe('public:true')
        expect(removeSearchTerm(input, terms[0])).toBe('alpha beta')
    })

    it('with no known keys, is exactly the words', () => {
        expect(parseSearchQuery('public:true', new Set())).toEqual({ words: 'public:true', filters: [], terms: [] })
    })
})

describe('describePropertyFilter', () => {
    it('reads as the chip text', () => {
        expect(describePropertyFilter({ key: 'public', value: 'true', prefix: false, negated: false })).toBe('public = true')
        expect(describePropertyFilter({ key: 'status', value: 'done', prefix: false, negated: true })).toBe('not status = done')
        expect(describePropertyFilter({ key: 'status', value: null, prefix: false, negated: false })).toBe('status is set')
        expect(describePropertyFilter({ key: 'status', value: null, prefix: false, negated: true })).toBe('status is not set')
        expect(describePropertyFilter({ key: 'date', value: '2026-09', prefix: true, negated: false })).toBe('date starts with 2026-09')
    })
})
