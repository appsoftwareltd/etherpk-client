/**
 * [[Search]] (CONTEXT.md): the state behind the modal.
 *
 * A plain observable rather than a rune store, so it can be driven from a command handler
 * outside any component — and so the whole thing unit-tests without a DOM.
 *
 * The shape follows the one fact that dominates this feature: the two groups are **not**
 * symmetrical. Names are answered from the in-memory snapshot the index worker pushes, with
 * no message boundary at all; text is a worker round trip. Names will always land first. The
 * design leans into that rather than trying to synchronise them, which is why they debounce
 * separately, page separately, and render as two independently-arriving groups.
 *
 * [[Property Filter]]s (ADR 0107) break the symmetry for names only while one is typed: the
 * documents passing a filter are a round trip too, so a filtered names group keeps its previous
 * rows until that answer lands, guarded the same way text is.
 */

import { conceptKey } from './backlinks'
import type { PropertyKeyInfo, PropertyMatch, PropertyValueInfo, SearchDocumentGroup } from './index-db'
import { parseNameQuery, rankNames, type NameMatchRow } from './name-match'
import { isSearchableTextQuery, onlyLeavesOut, parseSearchQuery, type PropertyFilter, type PropertyFilterTerm } from './search-query'
import { strongerMatchesOnly } from './view/augmentations/wikilink-complete-core'

/**
 * Rows of names per page. Few, because Names is a jump list, not something to page through, and
 * it sits above the Text group: a longer page pushes the slower group further down. A query of
 * Property Filters alone has no Text group, so its names are not paged (`namesPaged`).
 */
export const NAME_PAGE_SIZE = 5

/** Document groups per page of text results. */
export const TEXT_PAGE_SIZE = 10

/** The same wait as the wikilink popover's, long enough not to rank on every keystroke. */
export const NAME_DEBOUNCE_MS = 120

/** Longer than names: every keystroke is a worker round trip and an FTS query. */
export const TEXT_DEBOUNCE_MS = 250

/**
 * How often an index change may re-run an open Search.
 *
 * A THROTTLE, not a debounce. Opening a [[Knowledge Graph]] re-verifies every document, so
 * `onUpdated` arrives as a long burst — and a burst that keeps resetting a debounce would
 * starve the re-run entirely. A throttle guarantees one run per window however long the burst
 * lasts.
 */
export const REFRESH_THROTTLE_MS = 250

export type TextStatus =
    | { kind: 'idle' }
    /** Filters and no words: the names group lists the matching documents, and text has none. */
    | { kind: 'hidden' }
    | { kind: 'too-short' }
    /** Minus words and nothing to look for: a minus word only leaves blocks out of what is found. */
    | { kind: 'only-left-out' }
    | { kind: 'building'; done: number; total: number }
    | { kind: 'loading' }
    | { kind: 'ready' }
    | { kind: 'failed'; message: string }

/** A names row, with the values that matched when Property Filters narrowed the group. */
export interface SearchNameRow extends NameMatchRow {
    properties?: { key: string; value: string }[]
}

export interface SearchState {
    open: boolean
    query: string
    /**
     * Names, already paged. Answered synchronously, so it has no loading state of its own, unless
     * a Property Filter is typed: then it is the round trip's answer, and the previous rows stay
     * until it lands.
     */
    nameRows: SearchNameRow[]
    /**
     * The query `nameRows` answer. It trails `query` by the debounce (and, with a Property Filter,
     * the round trip), so a row can be known to answer what is in the box rather than what was.
     */
    nameQuery: string
    namePage: number
    nameTotal: number
    /**
     * Whether the names are shown a page at a time. Not when the query is Property Filters and no
     * words: the documents passing them are the whole answer, with no Text group below to keep in
     * view, so every one is listed and the results scroll.
     */
    namesPaged: boolean
    /** True while the index is still building — names are as partial as text is. */
    nameBuilding: boolean
    textGroups: SearchDocumentGroup[]
    /** The page asked for, which the pager shows at once. */
    textPage: number
    /**
     * The page `textGroups` and `textHasMore` belong to. It trails `textPage` while a page
     * request is in flight, and that gap is what stops a held → key running on past the last
     * page before any answer has said it is the last.
     */
    textShownPage: number
    textHasMore: boolean
    /** Capped; `textCountCapped` says the real number is higher. */
    textCount: number
    textCountCapped: boolean
    textStatus: TextStatus
    /** True when the graph holds encrypted content, so the Text group can say it is skipped. */
    hasEncryptedContent: boolean
    /** The Property Filters recognised in the query, in order, with where each sits: the chips. */
    filterTerms: PropertyFilterTerm[]
    /**
     * The keys the graph's searchable documents carry, most used first. What makes a typed `x:y`
     * a filter, and what the key suggestions offer. Empty until the first answer lands.
     */
    propertyKeys: PropertyKeyInfo[]
}

/** Everything the controller needs from the graph, injected so tests need no worker. */
export interface SearchSources {
    concepts(): readonly import('./index-db').ConceptCandidate[]
    searchText(query: string, offset: number, limit: number, filters?: readonly PropertyFilter[]): Promise<{
        groups: SearchDocumentGroup[]
        hasMore: boolean
    }>
    searchTextCount(query: string, filters?: readonly PropertyFilter[]): Promise<{ total: number; capped: boolean }>
    /** The keys the graph uses. Absent where there is no index to ask: nothing is then a filter. */
    propertyKeys?(): Promise<readonly PropertyKeyInfo[]>
    /** The values one key has, for the value suggestions. */
    propertyValues?(key: string): Promise<readonly PropertyValueInfo[]>
    /** Every document passing the filters, with the values they matched. */
    propertyMatch?(filters: readonly PropertyFilter[]): Promise<readonly PropertyMatch[]>
    /** Non-null while the index is still deriving: `{ done, total }`. */
    building(): { done: number; total: number } | null
    hasEncryptedContent?(): boolean
    /**
     * The graph's files whose names match `words`, best first: each a label, the file's reference
     * as its target, its kind as the detail, and its match score. Absent where the graph has no
     * files to list.
     */
    fileNames?(words: string): Promise<readonly (Pick<SearchNameRow, 'label' | 'target' | 'detail'> & { score: number })[]>
}

export interface SearchController {
    subscribe(listener: (state: SearchState) => void): () => void
    getState(): SearchState
    /**
     * Open, optionally seeded with a query. Running the search immediately is the point.
     * With no query (or an empty one) the last query is restored rather than cleared.
     */
    open(query?: string): void
    close(): void
    setQuery(query: string): void
    setNamePage(page: number): void
    setTextPage(page: number): void
    /** Re-run against a changed index (a document was edited while the modal was open). */
    refresh(): void
    /** The values a key has, for the suggestion list. Asked once per key per opening. */
    propertyValues(key: string): Promise<readonly PropertyValueInfo[]>
    dispose(): void
}

const EMPTY: SearchState = {
    open: false,
    query: '',
    nameRows: [],
    nameQuery: '',
    namePage: 0,
    nameTotal: 0,
    namesPaged: true,
    nameBuilding: false,
    textGroups: [],
    textPage: 0,
    textShownPage: 0,
    textHasMore: false,
    textCount: 0,
    textCountCapped: false,
    textStatus: { kind: 'idle' },
    hasEncryptedContent: false,
    filterTerms: [],
    propertyKeys: [],
}

export function createSearchController(sources: SearchSources): SearchController {
    let state: SearchState = { ...EMPTY }
    const listeners = new Set<(state: SearchState) => void>()
    let nameTimer: ReturnType<typeof setTimeout> | undefined
    let textTimer: ReturnType<typeof setTimeout> | undefined
    /**
     * Supersedes an in-flight answer. The same guard the Backlinks View uses: without it, a
     * slow reply for an older query overwrites a newer one, and results flicker backwards.
     */
    let textToken = 0
    /**
     * The query whose results are currently on screen. A re-run for the SAME query updates in
     * place instead of blanking to the skeleton: an index change is not a reason to take away
     * results the user is reading.
     */
    let loadedQuery: string | null = null
    let refreshTimer: ReturnType<typeof setTimeout> | undefined
    /** Supersedes a filtered names answer, as `textToken` does for text. */
    let nameToken = 0
    /** The keys a typed `x:y` may name, lower-cased: filters match keys ignoring case. */
    let knownKeys: ReadonlySet<string> = new Set()
    /** Value suggestions per lower-cased key, for this opening. */
    let valueCache = new Map<string, Promise<readonly PropertyValueInfo[]>>()

    function emit() {
        for (const listener of listeners) listener(state)
    }
    function set(patch: Partial<SearchState>) {
        state = { ...state, ...patch }
        emit()
    }

    function parsed() {
        return parseSearchQuery(state.query, knownKeys)
    }

    /**
     * Names: synchronous, from the pushed snapshot, when no filter is typed. Nothing here can fail
     * or be slow. With filters it is a round trip for the documents passing them; see
     * {@link runFilteredNames}.
     */
    function runNames() {
        const building = sources.building()
        const query = state.query
        const { words, filters, terms } = parsed()
        const namesPaged = !(filters.length > 0 && words.trim() === '')
        if (filters.length > 0 && sources.propertyMatch) {
            set({ filterTerms: terms, nameBuilding: building !== null, namesPaged })
            runFilteredNames(query, words, filters)
            return
        }
        const token = ++nameToken
        const all = words.trim() === '' ? [] : rankNames(sources.concepts(), words)
        set({
            nameRows: all,
            nameQuery: query,
            nameTotal: all.length,
            nameBuilding: building !== null,
            filterTerms: terms,
            namesPaged,
        })
        // The graph's files follow the documents, and land after them: listing files is a round
        // trip on a synced graph, and the names above must not wait for it. They go below every
        // row already shown, the row that makes a new page included.
        //
        // Documents and files are one group under one rule: a name found only by the starts of its
        // words is listed only while no name, document or file, holds the typed text. So a file
        // that holds it takes away documents matched by the starts of their words, the one case
        // where a row already shown moves; the New page row, which has no score, always stays.
        if (parseNameQuery(words).key === '' || !sources.fileNames) return
        void sources
            .fileNames(words)
            .then((files) => {
                if (token !== nameToken || files.length === 0) return
                const listed = [...all, ...files.map((file): SearchNameRow => ({ ...file, kind: 'file' }))]
                const rows = strongerMatchesOnly(listed, (row) => row.score ?? 0)
                set({ nameRows: rows, nameTotal: rows.length })
            })
            .catch(() => {
                // The documents stand without the files.
            })
    }

    /**
     * The names group narrowed to the documents passing `filters`. With words, the usual ranking
     * over just those documents' names and aliases, without the create row: a Draft carries no
     * Property. Without words, every matching document by name, each with the values it matched.
     */
    function runFilteredNames(query: string, words: string, filters: readonly PropertyFilter[]) {
        const token = ++nameToken
        void sources.propertyMatch!(filters)
            .then((documents) => {
                if (token !== nameToken) return
                const byKey = new Map(documents.map((doc) => [conceptKey(doc.concept), doc]))
                let rows: SearchNameRow[]
                if (words.trim() === '') {
                    rows = [...documents]
                        .sort((a, b) => a.concept.localeCompare(b.concept))
                        .map((doc) => ({
                            label: doc.concept,
                            target: doc.concept,
                            detail: doc.kind === 'journal' ? 'Journal' : 'Page',
                            kind: doc.kind,
                            properties: doc.properties,
                        }))
                } else {
                    const candidates = sources.concepts().filter((candidate) => {
                        if (candidate.kind === 'page' || candidate.kind === 'journal') return byKey.has(candidate.key)
                        if (candidate.kind === 'alias') return byKey.has(conceptKey(candidate.canonical ?? ''))
                        return false
                    })
                    rows = rankNames(candidates, words)
                        .filter((row) => row.kind !== 'draft')
                        .map((row) => {
                            const properties = byKey.get(conceptKey(row.target))?.properties ?? []
                            return properties.length > 0 ? { ...row, properties } : row
                        })
                }
                set({ nameRows: rows, nameQuery: query, nameTotal: rows.length })
            })
            .catch(() => {
                if (token !== nameToken) return
                set({ nameRows: [], nameQuery: query, nameTotal: 0 })
            })
    }

    /**
     * Ask for the graph's keys, and re-run when they change what the query means: until they
     * land, every `x:y` is words.
     */
    function loadKeys() {
        if (!sources.propertyKeys) return
        void sources
            .propertyKeys()
            .then((keys) => {
                if (!state.open) return
                const next = new Set(keys.map((info) => info.key.toLowerCase()))
                const before = parsed()
                knownKeys = next
                set({ propertyKeys: [...keys] })
                const after = parsed()
                if (JSON.stringify(before.filters) !== JSON.stringify(after.filters) || before.words !== after.words) {
                    runNames()
                    runText()
                }
            })
            .catch(() => undefined)
    }

    function runText() {
        const token = ++textToken
        const { words: query, filters } = parsed()
        const requestedPage = state.textPage
        if (filters.length > 0 && query.trim() === '') {
            set({
                textGroups: [],
                textHasMore: false,
                textCount: 0,
                textCountCapped: false,
                textStatus: { kind: 'hidden' },
            })
            return
        }
        if (!isSearchableTextQuery(query)) {
            set({
                textGroups: [],
                textHasMore: false,
                textCount: 0,
                textCountCapped: false,
                textStatus: query.trim() === '' ? { kind: 'idle' } : onlyLeavesOut(query) ? { kind: 'only-left-out' } : { kind: 'too-short' },
            })
            return
        }
        const building = sources.building()
        if (building) {
            // Refuse, explicitly. Partial text results are worse than none: the user cannot
            // tell "not found" from "not indexed yet", and a wrong "no" to "does anything
            // mention X?" is the one failure this feature must not have.
            set({
                textGroups: [],
                textHasMore: false,
                textCount: 0,
                textCountCapped: false,
                textStatus: { kind: 'building', done: building.done, total: building.total },
            })
            return
        }
        // Only show the skeleton when there is nothing to show. Re-running for a query whose
        // results are already up means an index change, and blanking them would make a stream
        // of changes look like a search that never finishes.
        const loadedKey = `${query}\u0000${JSON.stringify(filters)}`
        if (loadedQuery !== loadedKey || state.textGroups.length === 0) {
            set({ textStatus: { kind: 'loading' } })
        }
        void sources
            .searchText(query, requestedPage * TEXT_PAGE_SIZE, TEXT_PAGE_SIZE, filters)
            .then((page) => {
                if (token !== textToken) return
                loadedQuery = loadedKey
                set({
                    textGroups: page.groups,
                    textShownPage: requestedPage,
                    textHasMore: page.hasMore,
                    textStatus: { kind: 'ready' },
                    hasEncryptedContent: sources.hasEncryptedContent?.() ?? false,
                })
            })
            .catch((error: unknown) => {
                if (token !== textToken) return
                set({
                    textGroups: [],
                    textHasMore: false,
                    textStatus: {
                        kind: 'failed',
                        message:
                            error instanceof Error ? error.message : 'The search could not run.',
                    },
                })
            })
        // In parallel and never awaited together: a prefix query can make the count slow, and
        // it must not hold up the rows.
        void sources
            .searchTextCount(query, filters)
            .then((count) => {
                if (token !== textToken) return
                set({ textCount: count.total, textCountCapped: count.capped })
            })
            .catch(() => {
                if (token !== textToken) return
                set({ textCount: 0, textCountCapped: false })
            })
    }

    function schedule() {
        if (nameTimer) clearTimeout(nameTimer)
        if (textTimer) clearTimeout(textTimer)
        nameTimer = setTimeout(() => {
            nameTimer = undefined
            runNames()
        }, NAME_DEBOUNCE_MS)
        textTimer = setTimeout(() => {
            textTimer = undefined
            runText()
        }, TEXT_DEBOUNCE_MS)
    }

    return {
        subscribe(listener) {
            listeners.add(listener)
            listener(state)
            return () => listeners.delete(listener)
        },
        getState: () => state,
        open(query?: string) {
            // Reopening with nothing to say RESTORES the last query: closing on a result is
            // not abandoning the search, and starting blank would punish coming back.
            const next = query !== undefined && query.trim() !== '' ? query : state.query
            // The keys from the last opening stand in until this one's answer lands, so a
            // restored `public:true` does not flash as words first.
            state = { ...EMPTY, open: true, query: next, propertyKeys: state.propertyKeys }
            valueCache = new Map()
            emit()
            loadKeys()
            // Immediately, not debounced: a restored query whose results sat blank for a beat
            // reads as broken.
            runNames()
            runText()
        },
        close() {
            if (nameTimer) clearTimeout(nameTimer)
            if (textTimer) clearTimeout(textTimer)
            if (refreshTimer) clearTimeout(refreshTimer)
            nameTimer = textTimer = refreshTimer = undefined
            textToken++
            nameToken++
            set({ open: false })
        },
        setQuery(query) {
            // Both pagers reset: paging is for after you stop typing, and a page number that
            // survived a query change would point into a different result set.
            set({ query, namePage: 0, textPage: 0 })
            schedule()
        },
        setNamePage(page) {
            set({ namePage: Math.max(0, page) })
        },
        setTextPage(page) {
            set({ textPage: Math.max(0, page) })
            runText()
        },
        refresh() {
            if (!state.open || refreshTimer) return
            refreshTimer = setTimeout(() => {
                refreshTimer = undefined
                if (!state.open) return
                // An edit may have added or removed a key, and the cached values are stale too.
                valueCache = new Map()
                loadKeys()
                runNames()
                runText()
            }, REFRESH_THROTTLE_MS)
        },
        propertyValues(key) {
            const lower = key.toLowerCase()
            let values = valueCache.get(lower)
            if (!values) {
                values = sources.propertyValues ? sources.propertyValues(key).catch(() => []) : Promise.resolve([])
                valueCache.set(lower, values)
            }
            return values
        },
        dispose() {
            if (nameTimer) clearTimeout(nameTimer)
            if (textTimer) clearTimeout(textTimer)
            if (refreshTimer) clearTimeout(refreshTimer)
            listeners.clear()
        },
    }
}

/** The slice of name rows the current page shows: every row when the names are not paged. */
export function namePageRows(state: SearchState): SearchNameRow[] {
    if (!state.namesPaged) return state.nameRows
    const from = state.namePage * NAME_PAGE_SIZE
    return state.nameRows.slice(from, from + NAME_PAGE_SIZE)
}

/** Total pages of names, at least one so the pager never reads "0 of 0". */
export function namePageCount(state: SearchState): number {
    if (!state.namesPaged) return 1
    return Math.max(1, Math.ceil(state.nameTotal / NAME_PAGE_SIZE))
}

/** A page turn the ← and → keys can make: which group, and the page it lands on. */
export interface PageTurn {
    group: 'names' | 'text'
    page: number
}

/**
 * The page turn ← (`-1`) or → (`1`) makes while the highlight is on the row at `activeIndex`,
 * or `null` when there is no page that way.
 *
 * The group is the one the highlighted row is in. Indexes run through the current page's name
 * rows first and then the text hits, the same order the modal's single selection uses, so a
 * short last page of names hands over to text sooner.
 *
 * Names are held in full, so their page count is known. Text is fetched a page at a time and
 * `textHasMore` describes the page on screen, so a forward turn waits for the page asked for
 * to land; a backward one never needs to.
 */
export function pageTurnFor(state: SearchState, activeIndex: number, step: 1 | -1): PageTurn | null {
    if (activeIndex < namePageRows(state).length) {
        const page = state.namePage + step
        if (page < 0 || page >= namePageCount(state)) return null
        return { group: 'names', page }
    }
    if (state.textStatus.kind !== 'ready' || state.textGroups.length === 0) return null
    const page = state.textPage + step
    if (page < 0) return null
    if (step > 0 && (!state.textHasMore || state.textShownPage !== state.textPage)) return null
    return { group: 'text', page }
}

/**
 * One row the modal's single selection can land on, across BOTH groups: ArrowDown from the last
 * name row enters the text results. A name row opens a document, a file row a file, and a text hit
 * a document at the block that matched, which is why they carry different payloads. `id` tells
 * one row from another as the rows change, an alias from the page it names included.
 */
export type SearchSelectable =
    | { kind: 'name'; target: string; id: string }
    /** One of the graph's files, by its reference. */
    | { kind: 'file'; target: string; id: string }
    | { kind: 'hit'; target: string; line: number; id: string }

/** The rows on screen the highlight can be on, in order: this page's names, then the text hits. */
export function selectableResults(state: SearchState): SearchSelectable[] {
    const items: SearchSelectable[] = namePageRows(state).map((row) => ({
        kind: row.kind === 'file' ? 'file' : 'name',
        target: row.target,
        id: `${row.kind}\u0000${row.label}\u0000${row.target}`,
    }))
    for (const group of state.textGroups) {
        for (const hit of group.hits) items.push({ kind: 'hit', target: group.concept, line: hit.line, id: `hit\u0000${group.concept}\u0000${hit.line}` })
    }
    return items
}

/**
 * Where the highlight goes when the state changes under it: `null` is the box.
 *
 * A new query, or closing, returns to the box. A page turn is left as it was, since the turn puts
 * the highlight on the new page's first row itself. Otherwise the rows changed for the same query,
 * as when the files land after the documents and take away the ones matched only by the starts of
 * their words. Then the highlight stays on the row it was on, wherever that row now is, or goes
 * back to the box when the row is gone: Enter must open the row the person chose, never the one
 * that slid under the highlight.
 */
export function highlightAfterUpdate(previous: SearchState, next: SearchState, highlighted: number | null): number | null {
    if (next.query !== previous.query || !next.open) return null
    if (highlighted === null) return null
    const turned = next.namePage !== previous.namePage || next.textPage !== previous.textPage || next.textShownPage !== previous.textShownPage
    if (turned) return highlighted
    const chosen = selectableResults(previous)[highlighted]
    if (!chosen) return highlighted
    const at = selectableResults(next).findIndex((item) => item.id === chosen.id)
    return at === -1 ? null : at
}

/**
 * The row Enter opens, and so the row that wears the Enter hint: the highlighted row, however the
 * highlight got there (the arrows or the pointer), or the top result from the box (`null`). Null
 * when there are no rows.
 */
export function enterRowIndex(highlighted: number | null, count: number): number | null {
    if (count === 0) return null
    return highlighted ?? 0
}

/**
 * Where the highlight goes when Up (`-1`) or Down (`1`) is pressed in the Search box.
 *
 * `null` is the box itself: nothing highlighted, the caret in the field. It sits above the top
 * result, so Down from the box - wherever the caret is in the text - highlights the top result,
 * and Up from the top result goes back to the box. The bottom end clamps rather than wrapping:
 * holding Down to reach the last result and being thrown back to the top is disorienting, and
 * the list is a ranked set of answers, not a carousel.
 */
export function stepSearchHighlight(
    current: number | null,
    count: number,
    step: 1 | -1,
): number | null {
    if (count === 0) return null
    if (current === null) return step > 0 ? 0 : null
    if (step < 0) return current === 0 ? null : current - 1
    return Math.min(current + 1, count - 1)
}
