/**
 * Which [[Review History]] each [[Flashcard]] of a scan has. A Flashcard has no identity in the text
 * (Blocks have none, ADR 0016, and nothing is written into a Document), so each one's history is kept
 * under a random id with an anchor: where it was and what it said, as a [[Bookmark]] keeps one (ADR
 * 0160) and a block link names its Block (ADR 0209). After each scan the anchors are matched to the
 * Flashcards found, in this order, each pass taking only what the passes before it left:
 *
 * 1. **Unchanged or moved within its document**: the same document, the same words and the same
 *    Cloze, a Cloze known by the words it hides, so a Highlight added or taken away before it moves
 *    no other Cloze of the bullet to another's history. Among Flashcards with the same words, the
 *    ones nearest their old lines, keeping their order, so lines added or removed above them move
 *    none to another's history.
 * 2. **Back from a Protected Document**: an anchor kept without its words while its document was
 *    protected, matched by its exact fingerprint in the same document and the same Cloze.
 * 3. **A question and answer now Clozes**: the history of a card with no Cloze goes to Cloze 0 of
 *    the same document, words and line, once (ADR 0226, {@link matchAnswerToFirstCloze}).
 * 4. **Edited**: the same document and Cloze number, an anchor still found in the scan before (an
 *    orphaned one waits only for its exact words, so a new Question written where a deleted one was
 *    starts as new), and either words similar enough ({@link SIMILAR_WORDS})
 *    near where it is expected, or at least half its words kept ({@link KEPT_WORDS}) exactly where it
 *    is expected under the same parent (edited in place, as a block link's third step finds its
 *    Block). Where it is expected is its old line moved by as much as the Flashcards matched just
 *    above and below it moved. A Question rewritten is neither, and starts again (ADR 0222).
 * 5. **Moved to another document**: exactly the same words and Cloze, when exactly one anchor and
 *    exactly one Flashcard have them.
 *
 * Any Flashcard still without one gets a new id. An anchor nobody took is orphaned. Nothing of a
 * Protected Document is kept: its anchors lose their words, and keep only their line and
 * fingerprint, to be found again when it is unprotected.
 *
 * **Orphaned** anchors are kept, with their Flashcards' records, however long they have been
 * orphaned: a Block written back with the same words finds its history again in the first pass. The
 * history once deleted an orphan 30 days after it was first not found. A device decides that from
 * its own copy of the text, which may be behind: one back after a month away, or whose first scan
 * reads its old copy before the graph has caught up, removed the history of a Flashcard another
 * device or another Member had written back, and nothing it holds could tell it so (the model in
 * spec/flashcard-review-history, broken/SweepOnStaleText.cfg). An orphan costs one anchor and one
 * record, which is less than the Review log its Reviews keep.
 *
 * Pure apart from Web Crypto's SHA-256 (the fingerprint) and its random ids. Indexed by document and
 * words, so 10,000 Flashcards against 10,000 anchors never compares every pair.
 */
import { normaliseWords } from './markdown'
import type { Flashcard } from './scan'

/** Where a Flashcard's Review History was last found, kept with the history under its id. */
export interface FlashcardAnchor {
    document: string
    /** 0-based body line of its Block. */
    line: number
    /** Its Question's words (`normaliseWords`); '' while its document is protected. */
    words: string
    /** 24 bits of SHA-256 of its words, then of its parent's words, as twelve hex characters (ADR 0209's shape). */
    fingerprint: string
    /** Which Cloze of its Block it is; null for a Flashcard with an Answer. */
    cloze: number | null
    /**
     * The words a Cloze hides (`normaliseWords`), which name it among its Block's Clozes; '' while its
     * document is protected. Absent on a Flashcard with an Answer, and on an anchor written before it was kept.
     */
    hidden?: string
    /** When it was first not found (milliseconds since the epoch); null while it is found. */
    orphanedSince: number | null
}

/** What matching reads of a Flashcard. */
export type MatchableFlashcard = Pick<Flashcard, 'key' | 'kind' | 'document' | 'line' | 'cloze' | 'hidden' | 'words' | 'parentWords'>

export interface FlashcardMatchOptions {
    /** The time of this scan, in milliseconds since the epoch. */
    now: number
    isProtected(document: string): boolean
    /** A new random id; `crypto.randomUUID` when not given. */
    newId?: () => string
}

export interface FlashcardMatch {
    /** Each reviewable Flashcard's id, by its `key`. An Unfinished Flashcard, or one in a protected document, has none. */
    ids: Map<string, string>
    /** The anchors to write, by id: only those that changed or are new. */
    write: Map<string, FlashcardAnchor>
    /** Ids not found in this scan for the first time; their anchors in `write` carry `orphanedSince`. */
    orphaned: string[]
    /** Ids found again after being orphaned; their anchors in `write` no longer carry it. */
    found: string[]
}

/**
 * The lowest {@link similarity} at which an edited Question is still the same Flashcard. The measure
 * is the bookmark resolver's (ADR 0160), and so is the threshold: a Question with a word changed or
 * added scores about 0.75 and above, unrelated short ones that share only "the" 0.3 to 0.45.
 */
export const SIMILAR_WORDS = 0.7

/**
 * The share of its words ({@link sharedWords}) a Question must keep to be the same Flashcard when it
 * is exactly where expected under the same parent. One word changed in a Question of two words or
 * more keeps it; a Question rewritten starts again (ADR 0222), its old history orphaned.
 */
export const KEPT_WORDS = 0.5

/**
 * How far from where it is expected an edited Flashcard may be. Where it is expected already allows
 * for the lines added or removed between its matched neighbours, so this only covers a Flashcard
 * moved a little as well as edited.
 */
export const NEAR_LINES = 50

/** Hex characters in each half of a fingerprint. */
const HALF = 6

/** Groups with more pairs than this align by order alone (a mass of identical Questions). */
const ALIGN_LIMIT = 250_000

/** Groups with more pairs than this compare each Flashcard with its nearest anchors only. */
const PAIR_BUDGET = 4_096

/** The anchors compared with each Flashcard in a group over {@link PAIR_BUDGET}. */
const NEAREST_ANCHORS = 16

/** A Flashcard being matched. */
interface Card {
    flashcard: MatchableFlashcard
    doc: string
    fingerprint: string
    held: Held | null
    id: string | null
}

/** A stored anchor being matched. */
interface Held {
    id: string
    anchor: FlashcardAnchor
    doc: string
    card: Card | null
}

/**
 * Decide which id each Flashcard of a scan has, given the anchors kept so far (by id). See the module
 * comment for the order of the passes. One id is never given to two Flashcards.
 */
export async function matchFlashcards(flashcards: readonly MatchableFlashcard[], anchors: ReadonlyMap<string, FlashcardAnchor>, options: FlashcardMatchOptions): Promise<FlashcardMatch> {
    const newId = options.newId ?? (() => globalThis.crypto.randomUUID())
    const cards: Card[] = flashcards
        .filter((flashcard) => flashcard.kind !== 'unfinished' && !options.isProtected(flashcard.document))
        .map((flashcard) => ({ flashcard, doc: documentKey(flashcard.document), fingerprint: '', held: null, id: null }))
    await fingerprintAll(cards)

    const held: Held[] = []
    const hidden: Held[] = []
    for (const [id, anchor] of anchors) {
        const entry: Held = { id, anchor, doc: documentKey(anchor.document), card: null }
        if (options.isProtected(anchor.document)) hidden.push(entry)
        else held.push(entry)
    }

    // An anchor with no words (kept while its document was protected, or a Question that is only a
    // marker) is found by its fingerprint alone, so it never takes another Flashcard with no words.
    pairByKey(
        cards,
        held.filter((entry) => entry.anchor.words !== '' && entry.anchor.hidden !== undefined),
        (card) => `${card.doc}\n${clozeName(card.flashcard)}\n${card.flashcard.words}`,
        (entry) => `${entry.doc}\n${entry.anchor.cloze === null || entry.anchor.cloze === undefined ? '-' : `=${entry.anchor.hidden}`}\n${entry.anchor.words}`,
    )
    // An anchor kept before Clozes were known by their words is known by its number.
    pairByKey(
        cards,
        held.filter((entry) => entry.anchor.words !== '' && entry.anchor.hidden === undefined),
        (card) => `${card.doc}\n${clozeOf(card.flashcard.cloze)}\n${card.flashcard.words}`,
        (entry) => `${entry.doc}\n${clozeOf(entry.anchor.cloze)}\n${entry.anchor.words}`,
    )
    pairByKey(
        cards,
        held.filter((entry) => entry.anchor.words === ''),
        (card) => `${card.doc}\n${clozeOf(card.flashcard.cloze)}\n${card.fingerprint}`,
        (entry) => `${entry.doc}\n${clozeOf(entry.anchor.cloze)}\n${entry.anchor.fingerprint}`,
    )
    matchAnswerToFirstCloze(cards, held)
    matchEdits(cards, held)
    matchMoves(cards, held)
    giveNewIds(cards, anchors, newId)

    return outcome(cards, held, hidden, options.now)
}

/** A document's name as matching compares it: names are compared without regard to case. */
function documentKey(name: string): string {
    return name.normalize('NFC').toLowerCase()
}

/** What names a Cloze among its Block's: the words it hides; '-' for a Flashcard with an Answer. */
function clozeName(flashcard: MatchableFlashcard): string {
    return flashcard.cloze === null ? '-' : `=${normaliseWords(flashcard.hidden ?? '')}`
}

/** A Cloze index as part of a key: stored anchors may hold `undefined` for null. */
function clozeOf(cloze: number | null | undefined): string {
    return cloze === null || cloze === undefined ? '-' : String(cloze)
}

/** The first {@link HALF} hex characters of the SHA-256 of `words`. */
async function half(words: string): Promise<string> {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(words))
    return [...new Uint8Array(digest, 0, HALF / 2)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** A Flashcard's fingerprint: 24 bits of SHA-256 of its Question's words, then of its parent's words. */
export async function flashcardFingerprint(words: string, parentWords: string): Promise<string> {
    return (await half(words)) + (await half(parentWords))
}

/** Each card's fingerprint, each distinct text hashed once. */
async function fingerprintAll(cards: Card[]): Promise<void> {
    const texts = new Set<string>()
    for (const card of cards) texts.add(card.flashcard.words).add(card.flashcard.parentWords)
    const halves = new Map<string, string>()
    await Promise.all([...texts].map(async (text) => halves.set(text, await half(text))))
    for (const card of cards) card.fingerprint = halves.get(card.flashcard.words)! + halves.get(card.flashcard.parentWords)!
}

/** Join a card and an anchor. */
function link(card: Card, entry: Held): void {
    card.held = entry
    entry.card = card
}

/**
 * Pair the cards and anchors not yet taken that share a key, nearest lines first and keeping their
 * order within each key ({@link align}).
 */
function pairByKey(cards: readonly Card[], held: readonly Held[], cardKey: (card: Card) => string, heldKey: (entry: Held) => string): void {
    const anchorsByKey = groupBy(held, (entry) => (entry.card ? null : heldKey(entry)))
    const cardsByKey = groupBy(cards, (card) => (card.held ? null : cardKey(card)))
    for (const [key, group] of cardsByKey) {
        const entries = anchorsByKey.get(key)
        if (entries) pairInOrder(group, entries)
    }
}

/** Pair cards and anchors of one key by their lines ({@link align}). */
function pairInOrder(group: Card[], entries: Held[]): void {
    group.sort((a, b) => a.flashcard.line - b.flashcard.line)
    // Ties go to the smaller id, so every device picks the same anchor whatever order its replica
    // lists them in: two devices that scanned before they met hold two anchors for one Flashcard.
    entries.sort((a, b) => a.anchor.line - b.anchor.line || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    const pairs = align(
        group.map((card) => card.flashcard.line),
        entries.map((entry) => entry.anchor.line),
    )
    for (const [i, j] of pairs) link(group[i], entries[j])
}

/**
 * The pairing of two ascending lists of lines that keeps their order, pairs as many as the shorter
 * holds, and moves the lines least in total (a dynamic programme over both lists). Keeping the order
 * is what keeps two Flashcards with the same words on their own histories when lines are added
 * above both: the nearest pairing would swap them. On a tie the earlier line is taken. Returns index
 * pairs into `xs` and `ys`.
 */
function align(xs: readonly number[], ys: readonly number[]): [number, number][] {
    if (xs.length === 0 || ys.length === 0) return []
    if (xs.length > ys.length) return align(ys, xs).map(([j, i]) => [i, j])
    if (xs.length * ys.length > ALIGN_LIMIT) return xs.map((_x, i) => [i, i])
    return walkBack(xs, ys, alignmentCosts(xs, ys))
}

/**
 * The table `align` reads its pairing from, row-major with `ys.length + 1` columns: at row `i` and
 * column `j`, the least total distance pairing all of `xs[0..i)` with some of `ys[0..j)`, Infinity
 * where `j < i` leaves too few. On a tie a row keeps the earlier `y` (it skips the later one).
 */
function alignmentCosts(xs: readonly number[], ys: readonly number[]): Float64Array {
    const width = ys.length + 1
    const cost = new Float64Array((xs.length + 1) * width)
    for (let i = 1; i <= xs.length; i++) {
        cost.fill(Infinity, i * width, i * width + i)
        for (let j = i; j < width; j++) {
            const skip = cost[i * width + j - 1]
            const take = cost[(i - 1) * width + j - 1] + Math.abs(xs[i - 1] - ys[j - 1])
            cost[i * width + j] = Math.min(take, skip)
        }
    }
    return cost
}

/** The pairs `alignmentCosts` chose, read back from its last cell. */
function walkBack(xs: readonly number[], ys: readonly number[], cost: Float64Array): [number, number][] {
    const width = ys.length + 1
    const pairs: [number, number][] = []
    let j = ys.length
    for (let i = xs.length; i > 0; j--) {
        const take = cost[(i - 1) * width + j - 1] + Math.abs(xs[i - 1] - ys[j - 1])
        // Skipping `ys[j - 1]` was as good: the earlier y is the one paired.
        if (j > i && cost[i * width + j - 1] <= take) continue
        pairs.push([i - 1, j - 1])
        i--
    }
    return pairs.reverse()
}

/** How far the Flashcards matched in one document moved: by old line, ascending. */
interface Shift {
    old: number
    by: number
}

/** The lines each document's matched Flashcards moved by, from the pairs made so far within a document. */
function shiftsByDocument(cards: readonly Card[]): Map<string, Shift[]> {
    const moved = cards.filter((card) => card.held?.doc === card.doc)
    const shifts = groupBy(moved, (card) => card.doc)
    const out = new Map<string, Shift[]>()
    for (const [doc, list] of shifts) {
        out.set(doc, list.map((card) => ({ old: card.held!.anchor.line, by: card.flashcard.line - card.held!.anchor.line })).sort((a, b) => a.old - b.old))
    }
    return out
}

/** Where an anchor's Flashcard is expected now, by the shift of its matched neighbour above and of the one below. */
interface Expected {
    above: number
    below: number
}

/**
 * Where an anchor's Flashcard is expected now: its old line moved as the nearest matched Flashcard
 * above it moved, and as the nearest below moved. Lines added or removed between the two put it
 * somewhere between. With a neighbour on one side only, both are that one's; with none, where it was.
 */
function expectedLines(shifts: readonly Shift[] | undefined, line: number): Expected {
    if (!shifts || shifts.length === 0) return { above: line, below: line }
    const after = firstIndex(shifts.length, (i) => shifts[i].old > line)
    const above = shifts[after - 1] ?? shifts[after]
    const below = above.old === line ? above : (shifts[after] ?? above)
    return { above: line + above.by, below: line + below.by }
}

/** A possible pairing in the edit pass, with what ranks it. */
interface Candidate {
    card: Card
    entry: Held
    /** 0: similar and in place; 1: similar; 2: in place alone. */
    tier: number
    similarity: number
    distance: number
}

/** One document's and one Cloze index's cards and anchors left for the edit pass. */
interface EditGroup {
    doc: string
    cards: Card[]
    held: Held[]
}

/**
 * The edit pass: in each document and Cloze, pair what the exact passes left. A pair counts when the
 * words are similar ({@link SIMILAR_WORDS}) within {@link NEAR_LINES} of where the anchor's Flashcard
 * is expected, or when the Flashcard sits exactly where expected under the same parent with at least
 * {@link KEPT_WORDS} of its words (edited in place). Pairs are taken best first: similar and in place,
 * then similar, then in place alone; within each, the most similar, then the nearest.
 */
function matchEdits(cards: readonly Card[], held: readonly Held[]): void {
    const shifts = shiftsByDocument(cards)
    const bigramCache = new Map<string, Map<string, number>>()
    const candidates: Candidate[] = []
    for (const group of editGroups(cards, held)) {
        const expected = new Map(group.held.map((entry) => [entry, expectedLines(shifts.get(group.doc), entry.anchor.line)]))
        for (const [card, entry] of pairsToWeigh(group.cards, group.held, expected)) {
            const candidate = weigh(card, entry, expected.get(entry)!, bigramCache)
            if (candidate) candidates.push(candidate)
        }
    }
    candidates.sort((a, b) => a.tier - b.tier || b.similarity - a.similarity || a.distance - b.distance || a.card.flashcard.line - b.card.flashcard.line || a.entry.anchor.line - b.entry.anchor.line)
    for (const { card, entry } of candidates) if (!card.held && !entry.card) link(card, entry)
}

/**
 * The groups with both cards and anchors left, by document and Cloze. An anchor with no words waits
 * for its fingerprint, and an orphaned one for its exact words: a Question written where a deleted
 * one was is a new Flashcard, not an edit.
 */
function editGroups(cards: readonly Card[], held: readonly Held[]): EditGroup[] {
    const groups = new Map<string, EditGroup>()
    const groupOf = (doc: string, cloze: number | null | undefined) => {
        const key = `${doc}\n${clozeOf(cloze)}`
        let group = groups.get(key)
        if (!group) groups.set(key, (group = { doc, cards: [], held: [] }))
        return group
    }
    for (const card of cards) if (!card.held) groupOf(card.doc, card.flashcard.cloze).cards.push(card)
    // Only an anchor found in the scan before: an orphaned one comes back by its exact words alone.
    for (const entry of held) if (!entry.card && entry.anchor.words !== '' && (entry.anchor.orphanedSince ?? null) === null) groupOf(entry.doc, entry.anchor.cloze).held.push(entry)
    return [...groups.values()].filter((group) => group.cards.length > 0 && group.held.length > 0)
}

/** How a card and an anchor rank as an edit of one another, or null when they are not one. */
function weigh(card: Card, entry: Held, where: Expected, cache: Map<string, Map<string, number>>): Candidate | null {
    const line = card.flashcard.line
    const distance = Math.max(0, Math.min(where.above, where.below) - line, line - Math.max(where.above, where.below))
    const sameParent = card.fingerprint.slice(HALF) === entry.anchor.fingerprint.slice(HALF)
    const inPlace = (line === where.above || line === where.below) && sameParent && sharedWords(card.flashcard.words, entry.anchor.words) >= KEPT_WORDS
    const score = similarityOf(card.flashcard.words, entry.anchor.words, cache)
    const similar = score >= SIMILAR_WORDS && distance <= NEAR_LINES
    if (!similar && !inPlace) return null
    const tier = !similar ? 2 : inPlace ? 0 : 1
    return { card, entry, tier, similarity: score, distance }
}

/**
 * The pairs of one group worth weighing: all of them in a small group, and in a large one (a mass
 * edit) each card with the {@link NEAREST_ANCHORS} anchors expected nearest it.
 */
function pairsToWeigh(cards: readonly Card[], held: readonly Held[], expected: ReadonlyMap<Held, Expected>): [Card, Held][] {
    if (cards.length * held.length <= PAIR_BUDGET) return cards.flatMap((card) => held.map((entry): [Card, Held] => [card, entry]))
    const byLine = [...held].sort((a, b) => expected.get(a)!.above - expected.get(b)!.above)
    const lines = byLine.map((entry) => expected.get(entry)!.above)
    const pairs: [Card, Held][] = []
    for (const card of cards) {
        const line = card.flashcard.line
        let right = firstIndex(lines.length, (i) => lines[i] >= line)
        let left = right - 1
        for (let taken = 0; taken < NEAREST_ANCHORS && (left >= 0 || right < lines.length); taken++) {
            const takeLeft = right >= lines.length || (left >= 0 && line - lines[left] <= lines[right] - line)
            pairs.push([card, byLine[takeLeft ? left-- : right++]])
        }
    }
    return pairs
}

/** The first index below `length` for which `test` holds, where it holds for every index after one that does; `length` when none. */
function firstIndex(length: number, test: (index: number) => boolean): number {
    let low = 0
    let high = length
    while (low < high) {
        const mid = (low + high) >> 1
        if (test(mid)) high = mid
        else low = mid + 1
    }
    return low
}

/** `items` grouped by `keyOf`, in the order met; an item whose key is null is left out. */
function groupBy<T>(items: Iterable<T>, keyOf: (item: T) => string | null): Map<string, T[]> {
    const groups = new Map<string, T[]>()
    for (const item of items) {
        const key = keyOf(item)
        if (key === null) continue
        const list = groups.get(key)
        if (list) list.push(item)
        else groups.set(key, [item])
    }
    return groups
}

/**
 * The pass that moves a question-and-answer card's history to a Cloze (ADR 0226). Before it,
 * Highlights were hidden only on a Flashcard with no Answer, so one with both was a single card;
 * now its Highlights are Clozes, and its history goes to the first of them: the anchor of a card
 * with no Cloze, not taken by the exact passes, and Cloze 0 of the same document, with the same
 * words (`normaliseWords` drops the `==`, so the words are the same) on the same line. The id is
 * kept, so two devices that each run it give the Cloze the same id; with two such anchors (two
 * devices made one each before they met) the smaller id is taken, as `pairInOrder` takes it. Once
 * taken, the anchor is a Cloze's, which the exact pass finds from then on, so it runs once. It
 * runs before the edit pass, so no other Cloze is paired with the anchor first; and it also keeps
 * the history of a question and answer whose question gains a Highlight.
 */
function matchAnswerToFirstCloze(cards: readonly Card[], held: readonly Held[]): void {
    const keyOf = (doc: string, line: number, words: string) => `${doc}\n${line}\n${words}`
    const anchorsByKey = groupBy(held, (entry) => (entry.card || entry.anchor.words === '' || (entry.anchor.cloze ?? null) !== null ? null : keyOf(entry.doc, entry.anchor.line, entry.anchor.words)))
    for (const card of cards) {
        if (card.held || card.flashcard.cloze !== 0) continue
        const entries = anchorsByKey.get(keyOf(card.doc, card.flashcard.line, card.flashcard.words))?.filter((entry) => !entry.card)
        if (!entries || entries.length === 0) continue
        entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        link(card, entries[0])
    }
}

/**
 * The move pass: a Flashcard with exactly the words and Cloze of an anchor in another document, when
 * it is the only Flashcard left with them and the anchor the only anchor. Two of either could be a
 * copy rather than a move, so neither is taken.
 */
function matchMoves(cards: readonly Card[], held: readonly Held[]): void {
    const keyOf = (cloze: number | null | undefined, words: string) => `${clozeOf(cloze)}\n${words}`
    const anchorsByKey = groupBy(held, (entry) => (entry.card || entry.anchor.words === '' ? null : keyOf(entry.anchor.cloze, entry.anchor.words)))
    const cardsByKey = groupBy(cards, (card) => (card.held ? null : keyOf(card.flashcard.cloze, card.flashcard.words)))
    for (const [key, group] of cardsByKey) {
        const entries = anchorsByKey.get(key) ?? []
        if (group.length === 1 && entries.length === 1 && group[0].doc !== entries[0].doc) link(group[0], entries[0])
    }
}

/** A new id for each card left, never one an anchor or another card has. */
function giveNewIds(cards: readonly Card[], anchors: ReadonlyMap<string, FlashcardAnchor>, newId: () => string): void {
    const taken = new Set(anchors.keys())
    for (const card of cards) {
        if (card.held) continue
        let id = newId()
        for (let tries = 1; taken.has(id) && tries < 8; tries++) id = newId()
        if (taken.has(id)) throw new Error(`newId gave ${id}, an id already in use, eight times running`)
        taken.add(id)
        card.id = id
    }
}

/** What the passes decided, as ids, anchors to write and lists of what changed. */
function outcome(cards: readonly Card[], held: readonly Held[], hidden: readonly Held[], now: number): FlashcardMatch {
    const result: FlashcardMatch = { ids: new Map(), write: new Map(), orphaned: [], found: [] }
    for (const card of cards) recordFound(result, card)
    for (const entry of held) if (!entry.card) recordMissing(result, entry, now)
    // A protected document's anchors keep no words. They are neither orphaned nor forgotten: the
    // document is still there, and its Flashcards come back when it is unprotected.
    for (const entry of hidden) if (entry.anchor.words !== '' || (entry.anchor.hidden ?? '') !== '') result.write.set(entry.id, { ...entry.anchor, words: '', ...(entry.anchor.hidden === undefined ? {} : { hidden: '' }) })
    return result
}

/** A card's id, its anchor when that changed, and whether it was orphaned until now. */
function recordFound(result: FlashcardMatch, card: Card): void {
    const id = card.held?.id ?? card.id!
    result.ids.set(card.flashcard.key, id)
    const { document, line, cloze, words } = card.flashcard
    const next: FlashcardAnchor = { document, line, words, fingerprint: card.fingerprint, cloze, ...(cloze === null ? {} : { hidden: normaliseWords(card.flashcard.hidden ?? '') }), orphanedSince: null }
    const previous = card.held?.anchor
    if (!previous || !sameAnchor(previous, next)) result.write.set(id, next)
    if ((previous?.orphanedSince ?? null) !== null) result.found.push(id)
}

/** An anchor nobody took: orphaned now, when it was found until now. It is kept however long it stays orphaned (see the top). */
function recordMissing(result: FlashcardMatch, entry: Held, now: number): void {
    if ((entry.anchor.orphanedSince ?? null) !== null) return
    result.write.set(entry.id, { ...entry.anchor, orphanedSince: now })
    result.orphaned.push(entry.id)
}

function sameAnchor(a: FlashcardAnchor, b: FlashcardAnchor): boolean {
    return (
        a.document === b.document &&
        a.line === b.line &&
        a.words === b.words &&
        a.fingerprint === b.fingerprint &&
        (a.cloze ?? null) === (b.cloze ?? null) &&
        a.hidden === b.hidden &&
        (a.orphanedSince ?? null) === (b.orphanedSince ?? null)
    )
}

/**
 * How many words two Questions share, from 0 to 1: the Dice coefficient over their words, each word
 * counted as often as it is written. One word changed in a Question of n words scores (n - 1) / n.
 */
export function sharedWords(a: string, b: string): number {
    const x = a.split(' ').filter(Boolean)
    const y = b.split(' ').filter(Boolean)
    if (x.length + y.length === 0) return 1
    const left = new Map<string, number>()
    for (const word of x) left.set(word, (left.get(word) ?? 0) + 1)
    let shared = 0
    for (const word of y) {
        const count = left.get(word) ?? 0
        if (count === 0) continue
        shared++
        left.set(word, count - 1)
    }
    return (2 * shared) / (x.length + y.length)
}

/**
 * How alike two texts are, from 0 (no pair of characters in common) to 1 (equal): the Dice
 * coefficient over character bigrams. The measure the bookmark resolver uses (ADR 0160): it forgives
 * a typo or a word's ending as well as a word changed, and costs one pass over each text.
 */
export function similarity(a: string, b: string): number {
    return similarityOf(a, b, new Map())
}

function similarityOf(a: string, b: string, cache: Map<string, Map<string, number>>): number {
    if (a === b) return 1
    if (a.length < 2 || b.length < 2) return 0
    const x = bigrams(a, cache)
    const y = bigrams(b, cache)
    let shared = 0
    for (const [pair, count] of x) shared += Math.min(count, y.get(pair) ?? 0)
    return (2 * shared) / (a.length - 1 + (b.length - 1))
}

function bigrams(text: string, cache: Map<string, Map<string, number>>): Map<string, number> {
    let counts = cache.get(text)
    if (counts) return counts
    counts = new Map()
    for (let i = 0; i < text.length - 1; i++) {
        const pair = text.slice(i, i + 2)
        counts.set(pair, (counts.get(pair) ?? 0) + 1)
    }
    cache.set(text, counts)
    return counts
}
