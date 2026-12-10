/**
 * [[Former Name]]s: the names pages had before a rename that updated the links, remembered on this
 * device for each graph, so a history entry or an address under an old name still reaches the page.
 *
 * A rename that updates the links leaves nothing in the graph that answers to the old name: an
 * Alias would, and is written into the page, but this rename was chosen so that none is. A history
 * entry keeps the name it was written under, so Back onto it opened an empty Draft over the old
 * name. A Former Name is kept on this device alone (ADR 0013: navigation state is never synced) and
 * gives way to the graph: while a Document answers to the old name, by its title or an alias, that
 * Document is the one the name opens.
 *
 * Renames made on other devices are recorded too, as this device follows them (`followRename`).
 */

import { conceptKey } from '#lib/storage/fs/identity.js'

export const FORMER_NAMES_KEY_PREFIX = 'etherpk-former-names:'
const VERSION = 1
/** Oldest renames go first past this many, so a graph renamed often cannot grow the payload unboundedly. */
const MAX_ENTRIES = 500

/** Where a Former Name leads, and when it was recorded: a number that grows with each record. */
export interface FormerName {
    to: string
    at: number
}

/**
 * A rename from `from` to `to` that updated the links, recorded as number `at`: `from` now leads to
 * `to`. Kept by concept key, so case does not count. A name that led to `from` now leads to `to`
 * too, so every name a page had leads to its name now in one step, and keeps doing so after another
 * page takes one of them. One that would lead to itself, a page renamed back, is forgotten. A change
 * of case alone records nothing, since the old spelling reaches the page as it is.
 *
 * `since` is the number the rename was given as it began, when it is recorded later than that: a
 * rename made here is recorded once the store has finished it, and renames followed from another
 * device can be recorded in between. Those are newer: where the page went from `to` meanwhile is
 * where `from` leads, an entry they made is not rechained, and a newer rename away from `from`
 * stands.
 */
export function recordFormerName(names: Map<string, FormerName>, from: string, to: string, at: number, since = at): void {
    const fromKey = conceptKey(from)
    if (fromKey === conceptKey(to)) return
    const target = whereItWent(names, to, since)
    rechain(names, fromKey, target, since)
    const newer = names.get(fromKey)
    if (newer && newer.at >= since) return
    // Deleted first, so a name recorded again goes to the end of the order, as the most recent.
    names.delete(fromKey)
    if (fromKey !== conceptKey(target)) names.set(fromKey, { to: target, at })
    forgetOldest(names)
}

/** Where the page that took `to` is now: on, when it left `to` after `since`, else `to`. */
function whereItWent(names: ReadonlyMap<string, FormerName>, to: string, since: number): string {
    const movedOn = names.get(conceptKey(to))
    return movedOn && movedOn.at >= since ? movedOn.to : to
}

/**
 * Every name recorded before `since` that led to `fromKey` leads to `target` now; one that would
 * lead to itself is forgotten.
 */
function rechain(names: Map<string, FormerName>, fromKey: string, target: string, since: number): void {
    const targetKey = conceptKey(target)
    for (const [key, entry] of names) {
        if (entry.at >= since || conceptKey(entry.to) !== fromKey) continue
        if (key === targetKey) names.delete(key)
        else names.set(key, { to: target, at: entry.at })
    }
}

/** The oldest records go, past {@link MAX_ENTRIES}. */
function forgetOldest(names: Map<string, FormerName>): void {
    for (const key of names.keys()) {
        if (names.size <= MAX_ENTRIES) return
        names.delete(key)
    }
}

/**
 * The Document a history entry under `name` reaches, by its title, or null when the entry opens as
 * it always did. Null while a Document answers to `name` (`named`, by title or alias): a page
 * created under an old name, or renamed onto it, is the one it opens. Null too when the page the
 * name leads to has gone since.
 */
export function followFormerName(names: ReadonlyMap<string, FormerName>, name: string, named: (name: string) => string | null): string | null {
    if (named(name) !== null) return null
    const entry = names.get(conceptKey(name))
    if (entry === undefined) return null
    const owner = named(entry.to)
    return owner !== null && conceptKey(owner) !== conceptKey(name) ? owner : null
}

/** What the workspace says when a history entry under a Former Name opened the renamed page. */
export function formerNameMessage(from: string, to: string): string {
    return `${from} is now ${to}.`
}

/** One graph's Former Names on this device. */
export interface FormerNameStore {
    /**
     * A rename is beginning. Returns what records each name it moves once it has finished
     * ({@link recordFormerName}'s `since`): a rename made here is recorded after the store has
     * written it.
     */
    begin(): (from: string, to: string) => void
    /** A rename recorded as it happens: one followed from another device. */
    record(from: string, to: string): void
    /** {@link followFormerName} over this graph's Former Names. */
    follow(name: string, named: (name: string) => string | null): string | null
}

/** A stored entry: the name's key, where it leads, and when it was recorded. */
type StoredEntry = [string, string, number]

const isStoredEntry = (entry: unknown): entry is StoredEntry =>
    Array.isArray(entry) && entry.length === 3 && typeof entry[0] === 'string' && typeof entry[1] === 'string' && Number.isInteger(entry[2])

/**
 * The Former Names of graph `graphId`, kept in `storage` (localStorage) under a key of their own,
 * as the Reading Positions are. A stored list that cannot be read starts the graph with none, and
 * the console says why: it only costs history entries under old names their redirect.
 */
export function createFormerNames(graphId: string, storage: Storage | undefined = globalThis.localStorage): FormerNameStore {
    if (!storage) throw new Error('createFormerNames: no Storage available')
    const key = `${FORMER_NAMES_KEY_PREFIX}${graphId}`
    const names = load()
    let clock = Math.max(0, ...[...names.values()].map((entry) => entry.at + 1))

    function load(): Map<string, FormerName> {
        const raw = storage!.getItem(key)
        if (raw === null) return new Map()
        try {
            const parsed: unknown = JSON.parse(raw)
            const stored = typeof parsed === 'object' && parsed !== null ? (parsed as { version?: unknown; names?: unknown }) : {}
            if (stored.version === VERSION && Array.isArray(stored.names) && stored.names.every(isStoredEntry)) {
                return new Map(stored.names.map(([name, to, at]) => [name, { to, at }]))
            }
            console.warn(`[former-names] the stored Former Names of graph ${graphId} are not in a shape this version reads; starting with none`)
        } catch (error) {
            console.warn(`[former-names] the stored Former Names of graph ${graphId} could not be read; starting with none`, error)
        }
        return new Map()
    }

    function save(): void {
        const entries: StoredEntry[] = [...names].map(([name, entry]) => [name, entry.to, entry.at])
        try {
            storage!.setItem(key, JSON.stringify({ version: VERSION, names: entries }))
        } catch (error) {
            // The rename itself is done, and this tab still follows the name: only another tab,
            // or this one after a reload, will not. Said in the console, never in the rename's way.
            console.warn(`[former-names] the Former Names of graph ${graphId} could not be saved on this device`, error)
        }
    }

    function begin(): (from: string, to: string) => void {
        const since = clock++
        return (from, to) => {
            recordFormerName(names, from, to, clock++, since)
            save()
        }
    }

    return {
        begin,
        record: (from, to) => begin()(from, to),
        follow: (name, named) => followFormerName(names, name, named),
    }
}
