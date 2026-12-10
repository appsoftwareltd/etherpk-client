/**
 * The rows of the [[Library]]'s Deleted tab, and the two things done to several of them at once.
 *
 * A synced graph keeps a [[Deleted Document]] and a [[Deleted Asset]] for its retention period
 * (ADR 0184). The tab lists both in one list, the most recently deleted first, narrowed by name
 * and by which of the two a row is. A person can restore one, remove one for good, or tick several
 * and do either to all of them.
 *
 * Restoring several brings back every one that can come back. A document whose name another
 * document has taken since cannot, and is reported so the tab can ask for a name for each: the
 * restore never merges two documents and never picks a name for a person.
 *
 * Pure but for the calls on the {@link DeletedActions} handed in.
 */

import { nameMatchKey } from '#lib/document/name-match.js'
import { matchScore, strongerMatchesOnly } from '#lib/document/view/augmentations/wikilink-complete-core.js'
import type { DeletedListing } from '#lib/sync/version-history/version-history.js'

import { fileMatchKey } from './library-file-list'

export interface DeletedRow {
    /** The document's id or the asset's id: unique across both. */
    id: string
    kind: 'document' | 'file'
    /** What to call it: its name, or words that say it has none that could be read. */
    name: string
    /** A document that was a journal entry, by its day. */
    journal: boolean
    /** A file's stored bytes. */
    size?: number
    deletedAt: string | null
    removeAt: string | null
    /** A document's newest version, which is what a restore brings back. */
    versionId?: string
}

/** Which rows the tab shows. */
export type DeletedShow = 'all' | 'documents' | 'files'

export const DELETED_SHOWS: readonly { id: DeletedShow; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'documents', label: 'Documents' },
    { id: 'files', label: 'Files' },
]

/** Every deleted item as a row, the most recently deleted first. One with no deletion time is last. */
export function deletedRows(listing: Pick<DeletedListing, 'documents' | 'assets'>): DeletedRow[] {
    const documents = listing.documents.map((doc): DeletedRow => {
        const identity = doc.identity
        const journal = identity?.kind === 'journal'
        const name = !identity ? 'A deleted document' : journal ? (identity.date ?? 'A journal entry') : (identity.title ?? 'A deleted page')
        return { id: doc.docId, kind: 'document', name, journal, deletedAt: doc.deletedAt, removeAt: doc.removeAt, versionId: doc.newestVersionId }
    })
    const files = listing.assets.map(
        (asset): DeletedRow => ({ id: asset.assetId, kind: 'file', name: asset.name ?? 'A deleted file', journal: false, size: asset.size, deletedAt: asset.deletedAt, removeAt: asset.removeAt }),
    )
    const when = (row: DeletedRow) => (row.deletedAt === null ? Number.NEGATIVE_INFINITY : Date.parse(row.deletedAt))
    return [...documents, ...files].sort((a, b) => when(b) - when(a) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

/** The rows the tab lists for a filter and a choice of kind. A filter puts the best match first. */
export function listDeleted(rows: readonly DeletedRow[], filter: string, show: DeletedShow): DeletedRow[] {
    const ofKind = rows.filter((row) => show === 'all' || (show === 'documents') === (row.kind === 'document'))
    // A file's name is matched with its hyphens, underscores and dots read as spaces, as the
    // Files tab matches one. A document's name is matched as it is everywhere.
    const key = (row: DeletedRow, text: string) => (row.kind === 'file' ? fileMatchKey(text) : nameMatchKey(text))
    if (nameMatchKey(filter) === '') return ofKind
    const matches = ofKind
        .map((row, order) => ({ row, order, score: matchScore(key(row, row.name), key(row, filter)) }))
        .filter((match): match is { row: DeletedRow; order: number; score: number } => match.score !== null)
    // A name matched only by the starts of its words is listed only while no name holds the text.
    return strongerMatchesOnly(matches, (match) => match.score)
        .sort((a, b) => b.score - a.score || a.order - b.order)
        .map((match) => match.row)
}

/** What the tab asks of [[Version History]] for one row. Each rejects when the Sync Server refuses or cannot be reached. */
export interface DeletedActions {
    restoreDocument(row: DeletedRow, name?: string): Promise<{ kind: 'restored'; concept: string } | { kind: 'name-taken'; name: string } | { kind: 'refused'; why: string }>
    restoreFile(row: DeletedRow): Promise<'restored' | 'gone'>
    removeForGood(row: DeletedRow): Promise<void>
}

export interface RestoredMany {
    /** Rows that came back. */
    restored: DeletedRow[]
    /** Documents whose name is taken: each needs a name from the person. */
    needName: { row: DeletedRow; taken: string }[]
    /** Rows that did not come back, each with why. */
    failed: { row: DeletedRow; why: string }[]
}

const whyOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Restore each row in turn. One after another, since each restore writes to the graph and the
 * Sync Server answers them in order anyway. A failure stops nothing: the rest are still tried.
 */
export async function restoreMany(rows: readonly DeletedRow[], actions: DeletedActions): Promise<RestoredMany> {
    const result: RestoredMany = { restored: [], needName: [], failed: [] }
    for (const row of rows) {
        try {
            if (row.kind === 'file') {
                if ((await actions.restoreFile(row)) === 'gone') result.failed.push({ row, why: 'It has been deleted permanently.' })
                else result.restored.push(row)
                continue
            }
            const outcome = await actions.restoreDocument(row)
            if (outcome.kind === 'restored') result.restored.push(row)
            else if (outcome.kind === 'name-taken') result.needName.push({ row, taken: outcome.name })
            else result.failed.push({ row, why: outcome.why })
        } catch (error) {
            result.failed.push({ row, why: whyOf(error) })
        }
    }
    return result
}

export interface RemovedMany {
    removed: DeletedRow[]
    failed: { row: DeletedRow; why: string }[]
}

/** Remove each row for good, in turn. A failure stops nothing. */
export async function removeMany(rows: readonly DeletedRow[], actions: DeletedActions): Promise<RemovedMany> {
    const result: RemovedMany = { removed: [], failed: [] }
    for (const row of rows) {
        try {
            await actions.removeForGood(row)
            result.removed.push(row)
        } catch (error) {
            result.failed.push({ row, why: whyOf(error) })
        }
    }
    return result
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What a restore of several says: what came back first, then what still needs a name, then what failed. */
export function restoredManyMessage(result: RestoredMany): string {
    const said: string[] = []
    if (result.restored.length > 0) said.push(`Restored ${count(result.restored.length, 'item', 'items')}.`)
    if (result.needName.length > 0) {
        said.push(
            result.needName.length === 1
                ? `${result.needName[0].row.name} was not restored: another document now has that name. Enter a new name in its row.`
                : `${result.needName.length} documents were not restored: other documents now have their names. Enter a new name in each row.`,
        )
    }
    if (result.failed.length > 0) {
        said.push(
            result.failed.length === 1
                ? `${result.failed[0].row.name} could not be restored. ${result.failed[0].why}`
                : `${result.failed.length} items could not be restored. The first: ${result.failed[0].why}`,
        )
    }
    return said.join(' ')
}

/** What removing several for good says. */
export function removedManyMessage(result: RemovedMany): string {
    const said: string[] = []
    if (result.removed.length > 0) said.push(`Deleted ${count(result.removed.length, 'item', 'items')} permanently.`)
    if (result.failed.length > 0) {
        said.push(
            result.failed.length === 1
                ? `${result.failed[0].row.name} could not be deleted. ${result.failed[0].why}`
                : `${result.failed.length} items could not be deleted. The first: ${result.failed[0].why}`,
        )
    }
    return said.join(' ')
}
