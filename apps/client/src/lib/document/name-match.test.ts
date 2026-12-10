import { describe, expect, it } from 'vitest'

import type { ConceptCandidate } from './index-db'
import { NAME_MATCH_LIMIT, nameFilterDetail, nameMatchKey, parseNameQuery, rankNameFilter, rankNames } from './name-match'
import { matchScore } from './view/augmentations/wikilink-complete-core'

function page(display: string): ConceptCandidate {
    return { display, key: display.toLowerCase(), kind: 'page' }
}
function journal(display: string): ConceptCandidate {
    return { display, key: display.toLowerCase(), kind: 'journal' }
}
function alias(display: string, canonical: string): ConceptCandidate {
    return { display, key: display.toLowerCase(), kind: 'alias', canonical }
}
function pageless(display: string, references = 1): ConceptCandidate {
    return { display, key: display.toLowerCase(), kind: 'pageless', references }
}
function protectedPage(display: string): ConceptCandidate {
    return { ...page(display), protected: true }
}

describe('protected documents', () => {
    it('carries the index padlock flag onto the row, and only onto protected rows', () => {
        const rows = rankNames([protectedPage('Bank'), page('Banking')], 'bank')
        expect(rows.find((r) => r.label === 'Bank')).toMatchObject({ protected: true })
        expect(rows.find((r) => r.label === 'Banking')).not.toHaveProperty('protected')
        // The draft row is a page that does not exist yet; nothing protects it.
        expect(rows.find((r) => r.kind === 'draft')).toBeUndefined()
    })

    it('marks an alias row whose canonical document is protected', () => {
        const rows = rankNames(
            [{ ...alias('Savings', 'Bank'), protected: true }],
            'savings',
        )
        expect(rows[0]).toMatchObject({ kind: 'alias', target: 'Bank', protected: true })
    })
})

describe('nameMatchKey', () => {
    it('reads wikilink brackets as spaces', () => {
        expect(nameMatchKey('Test [[Document]]')).toBe('test document')
        expect(nameMatchKey('[[Physics]] Quantum Mechanics')).toBe('physics quantum mechanics')
    })

    it('uses a SPACE, not nothing, so adjacent links do not glue together', () => {
        // `[[A]][[B]]` must read as two words; stripping brackets outright gives "ab".
        expect(nameMatchKey('[[A]][[B]]')).toBe('a b')
    })

    it('collapses the whitespace the substitution creates', () => {
        expect(nameMatchKey('  [[A]]   [[B]]  ')).toBe('a b')
    })
})

describe('normalisation is what makes scoped concepts usable', () => {
    it('turns a match of the words one by one into an exact one', () => {
        // The measured reason the normalisation exists: raw, a scoped concept only matches word
        // by word, below every name that holds the typed text.
        expect(matchScore('Test [[Document]]', 'test document')!).toBeLessThan(150)
        expect(matchScore(nameMatchKey('Test [[Document]]'), nameMatchKey('test document'))).toBe(400)
    })
})

describe('rankNames', () => {
    it('finds a scoped concept by the words a human types', () => {
        const rows = rankNames([page('Test [[Document]]')], 'test document')
        expect(rows[0].label).toBe('Test [[Document]]')
        expect(rows[0].target).toBe('Test [[Document]]')
    })

    it('matches pages, journals and aliases', () => {
        const rows = rankNames([page('Physics'), journal('2026-07-27'), alias('EPK', 'EtherPK')], 'e')
        expect(rows.some((r) => r.kind === 'alias' && r.label === 'EPK')).toBe(true)
    })

    it('opens the CANONICAL document for an alias, not the alias name', () => {
        const rows = rankNames([alias('EPK', 'EtherPK')], 'epk')
        expect(rows[0]).toMatchObject({ label: 'EPK', target: 'EtherPK', detail: '→ EtherPK' })
    })

    it('offers pageless concepts, carrying their reference count', () => {
        // They have somewhere to go now — a Draft (ADR 0050) — and the count is the thing a
        // draft row can never show, which is what makes the two rows tell apart.
        const rows = rankNames([pageless('Someday', 4)], 'someday')
        expect(rows[0]).toMatchObject({ kind: 'pageless', target: 'Someday', detail: '4 references' })
    })

    it('says "1 reference", not "1 references"', () => {
        expect(rankNames([pageless('Once', 1)], 'once')[0].detail).toBe('1 reference')
    })

    it('opens a pageless concept under its own display, not the typed casing', () => {
        // The display is the majority casing the index derived; the Draft promotes with it.
        const rows = rankNames([pageless('Kanban', 3)], 'kanban')
        expect(rows[0]).toMatchObject({ label: 'Kanban', target: 'Kanban' })
    })

    it('an exact pageless match suppresses the draft row — both lead to the same Draft', () => {
        const rows = rankNames([pageless('Concern 2')], 'Concern 2')
        expect(rows).toHaveLength(1)
        expect(rows[0].kind).toBe('pageless')
    })

    it('an alias DOES suppress the draft row — the document exists under another name', () => {
        const rows = rankNames([alias('EPK', 'EtherPK')], 'EPK')
        expect(rows.some((r) => r.kind === 'draft')).toBe(false)
    })

    it('ranks a page above a pageless concept only when their scores tie', () => {
        const tied = rankNames([pageless('Physics'), page('Physics')], 'physics')
        expect(tied.map((r) => r.kind)).toEqual(['page', 'pageless'])

        // But an exact pageless name still beats a merely-prefixed page: you typed it.
        const scored = rankNames([pageless('Physics'), page('Physics Notes')], 'physics')
        expect(scored[0]).toMatchObject({ kind: 'pageless', label: 'Physics' })
    })

    it('returns nothing for an empty query', () => {
        // A jump box, not a dump of the graph — that is what the Library is for.
        expect(rankNames([page('Physics')], '')).toEqual([])
        expect(rankNames([page('Physics')], '   ')).toEqual([])
    })

    it('offers a draft row, always last, when nothing matches', () => {
        const rows = rankNames([page('Physics')], 'Recipes')
        expect(rows.at(-1)).toMatchObject({ kind: 'draft', label: 'Recipes', target: 'Recipes' })
    })

    it('does not offer to create something that already exists, even spelled differently', () => {
        // Compared on the normalised key, so the brackets do not hide the collision.
        const rows = rankNames([page('Test [[Document]]')], 'test document')
        expect(rows.some((r) => r.kind === 'draft')).toBe(false)

        const cased = rankNames([page('Physics')], 'physics')
        expect(cased.some((r) => r.kind === 'draft')).toBe(false)
    })

    it('ranks exact over prefix over substring', () => {
        const rows = rankNames([page('Quantum Physics'), page('Physics'), page('Physics Notes')], 'physics')
        expect(rows.map((r) => r.label).slice(0, 3)).toEqual(['Physics', 'Physics Notes', 'Quantum Physics'])
    })

    it('ranks a name with a word starting with the typed text above one holding it inside a word', () => {
        const rows = rankNames([page('Cigar Box'), page('Kitchen Garden')], 'gar')
        expect(rows.map((r) => r.label)).toEqual(['Kitchen Garden', 'Cigar Box', 'gar'])
    })

    it('leaves out letters-in-order matches while a name holds the typed text', () => {
        const graph = [page('Beans Plan'), page('Bed Easter Ants Notes Shed')]
        expect(rankNames(graph, 'beans').map((r) => r.label)).toEqual(['Beans Plan', 'beans'])
        // When the starts of words are all that match, they are listed.
        expect(rankNames(graph, 'bens').map((r) => r.label)).toEqual(['Bed Easter Ants Notes Shed', 'bens'])
    })

    it('finds a name by its words in another order', () => {
        const rows = rankNames([page('Garden Notes'), page('Kitchen')], 'notes garden')
        expect(rows.map((r) => r.label)).toEqual(['Garden Notes', 'notes garden'])
    })

    it('matches quoted text as a phrase, and never offers a name with a quote mark in it', () => {
        const graph = [page('Garden Notes'), page('Notes On The Garden')]
        expect(rankNames(graph, '"garden notes"').map((r) => r.label)).toEqual(['Garden Notes'])
        // Not held as typed: the phrase is not found word by word, and the New page row drops the quote marks.
        const rows = rankNames(graph, '"notes garden"')
        expect(rows.map((r) => r.label)).toEqual(['notes garden'])
        expect(rows[0]).toMatchObject({ kind: 'draft', target: 'notes garden' })
        // An unclosed quote, as while typing.
        expect(rankNames(graph, '"Garden No').map((r) => r.label)).toEqual(['Garden Notes', 'Garden No'])
    })

    it('leaves out names holding a word typed after a minus, and offers no page for it', () => {
        const graph = [page('Kitchen Garden'), page('Kitchen'), page('Kitchen Shelves')]
        expect(rankNames(graph, 'kitchen -garden').map((r) => r.label)).toEqual(['Kitchen', 'Kitchen Shelves'])
        // A whole word only: -gar leaves Kitchen Garden in.
        expect(rankNames(graph, 'kitchen -gar').map((r) => r.label)).toContain('Kitchen Garden')
        // A minus word alone searches for nothing.
        expect(rankNames(graph, '-garden')).toEqual([])
        expect(rankNames(graph, 'kitchen -"kitchen garden"').map((r) => r.label)).toEqual(['Kitchen', 'Kitchen Shelves'])
    })

    it('keeps a minus that stands alone or inside a name', () => {
        expect(rankNames([page('Garden - Notes')], 'garden - notes')[0]).toMatchObject({ label: 'Garden - Notes' })
        expect(rankNames([page('Seed-Garden')], 'seed-garden')[0]).toMatchObject({ label: 'Seed-Garden' })
    })

    it('caps the list, leaving the draft row reachable', () => {
        const many = Array.from({ length: 40 }, (_, n) => page(`Physics ${n}`))
        const rows = rankNames(many, 'physics')
        expect(rows.filter((r) => r.kind !== 'draft')).toHaveLength(NAME_MATCH_LIMIT)
    })
})

describe('rankNameFilter', () => {
    const graph = [page('Garden Shed'), page('Garden'), journal('2026-09-29'), alias('Plot', 'Garden'), pageless('Gardening'), page('Test [[Garden]]')]

    it('offers nothing until a name is typed', () => {
        expect(rankNameFilter(graph, '')).toEqual([])
        expect(rankNameFilter(graph, '   ')).toEqual([])
    })

    it('offers the exact name first, then names that start with it, then names holding it, A–Z within each', () => {
        expect(rankNameFilter(graph, 'garden').map((c) => c.display)).toEqual(['Garden', 'Garden Shed', 'Gardening', 'Test [[Garden]]'])
    })

    it('finds a scoped concept by its words, with no New page row', () => {
        expect(rankNameFilter(graph, 'test garden').map((c) => c.display)).toEqual(['Test [[Garden]]'])
        expect(rankNameFilter(graph, 'cabbages')).toEqual([])
    })

    it('stops at the limit', () => {
        expect(rankNameFilter(graph, 'g', 2)).toHaveLength(2)
    })

    it('leaves out letters-in-order matches while a name holds the typed text', () => {
        // g and s start Garden Shed; "gs" is held by none, so the starts of words are listed.
        expect(rankNameFilter(graph, 'gs').map((c) => c.display)).toEqual(['Garden Shed'])
        // g..d..n are letters inside Garden, not the starts of words: nothing matches.
        expect(rankNameFilter(graph, 'gdn')).toEqual([])
        // "gard" starts Garden, and Gift Card holds g..ard only by the starts of its words: it is left out.
        expect(rankNameFilter([...graph, page('Gift Card')], 'gard').map((c) => c.display)).not.toContain('Gift Card')
    })

    it('says what kind of name each offer is', () => {
        expect(rankNameFilter(graph, 'plot').map(nameFilterDetail)).toEqual(['alias of Garden'])
        expect(rankNameFilter(graph, 'gardening').map(nameFilterDetail)).toEqual(['no page yet'])
        expect(rankNameFilter(graph, '2026-09').map(nameFilterDetail)).toEqual(['journal'])
        expect(rankNameFilter(graph, 'garden shed').map(nameFilterDetail)).toEqual(['page'])
    })
})

describe('parseNameQuery', () => {
    it('takes out quote marks and minus words, keeping the typed case for a new page', () => {
        expect(parseNameQuery('"Garden Notes" -kitchen')).toEqual({
            key: 'garden notes',
            name: 'Garden Notes',
            terms: [{ text: 'garden notes', phrase: true }],
            excluded: ['kitchen'],
        })
    })

    it('reads the curly quote marks a phone types as quote marks', () => {
        expect(parseNameQuery('“Garden Notes” -„kitchen‟')).toEqual(parseNameQuery('"Garden Notes" -"kitchen"'))
        expect(parseNameQuery('“garden notes”').name).toBe('garden notes')
    })

    it('reads words outside quotes one by one', () => {
        expect(parseNameQuery('Notes  [[Garden]]').terms).toEqual([
            { text: 'notes', phrase: false },
            { text: 'garden', phrase: false },
        ])
    })
})
