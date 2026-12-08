/**
 * What the [[Library]]'s Files tab asks of the open graph: its files, where each is used, and a
 * delete. One interface over both backends, built by the workspace and handed over as a
 * workspace service, so the tab holds no storage code and this module tests without a workspace.
 *
 * A file documents link to can be deleted (ADR 0227): its references stay and show it as missing.
 * Several files are deleted together only after a question that leaves the linked ones out unless
 * the person ticks a box, so each file is asked about again when the delete runs, by the rule a
 * delete from a document uses: a mention of the file anywhere in a document, a Quick Note or a
 * readable Protected Document is a link. A file the person did not agree to delete with its links
 * is kept when a link has appeared since the question. A graph that is offline keeps every file,
 * and one whose delete cannot be undone keeps them while its index is still being built.
 */

import { type AssetByteReadiness, type FileDeletePlan, assetUsageNeedles, planFileDelete, quickNoteReferences } from '#lib/document/asset-delete.js'
import { type FileDeleteQuestion, holdingLine, namesSentence } from '#lib/document/file-delete-question.js'
import type { AssetReferenceDocument, AssetUsage } from '#lib/document/index-db.js'
import type { FileHoldings } from '#lib/document/pdf/orphan-notes.js'
import type { GraphFile } from '#lib/storage/graph-files.js'

import { type FileUsage, collectFileUsage } from './file-usage'

/** A [[Protected Document]]'s readable text: what a delete searches, and what a reference is read from. */
export interface ProtectedText {
    concept: string
    kind: 'page' | 'journal'
    /** The plaintext this device could read. Never kept past the question it was read for. */
    text: string
}

export interface ProtectedTexts {
    documents: ProtectedText[]
    /** Protected Documents that could not be read: locked, another member's, or not confirmed current. */
    unchecked: number
}

export interface LibraryFilesDeps {
    /** Every file the graph holds. */
    list(): Promise<GraphFile[]>
    /** The Asset identity a reference names on this backend. */
    identify(ref: string): string | null
    /** Every indexed document's file references, or null while the index is being built. */
    references(): Promise<AssetReferenceDocument[] | null>
    /** The index's count of mentions of an asset, or null while the index is being built. */
    mentions(needles: readonly string[]): Promise<AssetUsage | null>
    /** The readable text of every Protected Document, read once for each question. */
    protectedTexts(): Promise<ProtectedTexts>
    /** What each readable Protected Document references, from its text. */
    namesIn(text: string): string[]
    /** The text of every Quick Note the graph holds. */
    quickNoteTexts(): readonly string[]
    /** Whether a file's bytes may be destroyed right now (ADR 0054). */
    readiness(): Promise<AssetByteReadiness>
    /** Destroy the files. Answers how many went. */
    remove(ids: string[]): Promise<number>
    /**
     * What this person keeps on each of `files` that a delete takes with it: their annotations on
     * a PDF or an EBook, and a Favourite. A file with neither is left out. Absent where the graph
     * keeps none.
     */
    holdings?(files: readonly GraphFile[]): Promise<Map<string, FileHoldings>>
    /** A delete here cannot be undone: a folder graph, or a synced graph that keeps nothing. */
    permanent(): Promise<boolean>
}

/** Why a file the person asked to delete was kept. */
export type KeptReason =
    /** A link appeared after the person agreed to delete only files nothing links to. `documents` names it. */
    | 'used'
    | 'index-building'
    | 'offline'
    /** The delete itself failed. */
    | 'failed'

export interface KeptFile {
    file: GraphFile
    reason: KeptReason
    /** For `used`: the documents that use it, and "Quick notes" when a note does. */
    documents?: string[]
}

export interface DeletedFiles {
    deleted: GraphFile[]
    kept: KeptFile[]
    /** Protected Documents that could not be checked. A file used only in one of them was deleted. */
    unchecked: number
}

export interface LibraryFiles {
    list(): Promise<GraphFile[]>
    /** Where each file is used, or null while the index is being built and no answer can be given. */
    usage(files: readonly GraphFile[]): Promise<FileUsage | null>
    /**
     * Delete the files, and say which were kept and why. `linked`: `delete` when the person agreed to
     * delete files documents link to, `keep` when they agreed to delete only files nothing links to.
     */
    delete(files: readonly GraphFile[], options: { linked: 'delete' | 'keep' }): Promise<DeletedFiles>
    /** What this person keeps on each of `files` that a delete takes with it. A file with nothing is left out. */
    holdings(files: readonly GraphFile[]): Promise<Map<string, FileHoldings>>
}

/** Occurrences of any needle in `text`, each needle counted separately and non-overlapping. */
function occurrencesOf(text: string, needles: readonly string[]): number {
    let n = 0
    for (const needle of needles) {
        for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) n += 1
    }
    return n
}

/** Why a file the plan keeps is kept: it may not go yet, or a link appeared that the person did not agree to. */
function keptFor(file: GraphFile, plan: FileDeletePlan): KeptFile {
    if (plan.blockedBy) return { file, reason: plan.blockedBy }
    return { file, reason: 'used', documents: [...plan.documents.map((d) => d.concept), ...(plan.quickNotes ? ['Quick notes'] : [])] }
}

export function createLibraryFiles(deps: LibraryFilesDeps): LibraryFiles {
    return {
        list: () => deps.list(),
        holdings: async (files) => (await deps.holdings?.(files)) ?? new Map(),

        async usage(files) {
            const documents = await deps.references()
            if (documents === null) return null
            const hidden = await deps.protectedTexts()
            return collectFileUsage({
                files,
                identify: deps.identify,
                documents,
                protectedDocuments: hidden.documents.map(({ concept, kind, text }) => ({ concept, kind, names: deps.namesIn(text) })),
                unchecked: hidden.unchecked,
                noteTexts: deps.quickNoteTexts(),
            })
        },

        async delete(files, options) {
            const result: DeletedFiles = { deleted: [], kept: [], unchecked: 0 }
            if (files.length === 0) return result
            const permanent = await deps.permanent()
            // Read once for the whole delete: every file is searched for in the same plaintext.
            const hidden = await deps.protectedTexts()
            result.unchecked = hidden.unchecked
            const noteTexts = deps.quickNoteTexts()
            // One answer for the batch: whether bytes may go does not differ from file to file.
            let ready: Promise<AssetByteReadiness> | undefined
            const cleared: GraphFile[] = []
            for (const file of files) {
                const needles = assetUsageNeedles(file.id)
                const plan = await planFileDelete({
                    usage: () => deps.mentions(needles),
                    protectedUsage: async () => {
                        const found = hidden.documents
                            .map((document) => ({ concept: document.concept, kind: document.kind, references: occurrencesOf(document.text, needles) }))
                            .filter((document) => document.references > 0)
                        return { references: found.reduce((sum, document) => sum + document.references, 0), documents: found, locked: hidden.unchecked, unread: 0 }
                    },
                    readiness: () => (ready ??= deps.readiness()),
                    // Nothing is removed from a document here: every reference is a link.
                    ownReferences: 0,
                    quickNoteReferences: () => quickNoteReferences(noteTexts, needles),
                    permanent,
                })
                if (plan.allowed && (options.linked === 'delete' || !plan.linked)) cleared.push(file)
                else result.kept.push(keptFor(file, plan))
            }
            if (cleared.length === 0) return result
            try {
                await deps.remove(cleared.map((file) => file.id))
                result.deleted = cleared
            } catch {
                // Which of them went is not known, so none is reported as deleted: the list is read again.
                for (const file of cleared) result.kept.push({ file, reason: 'failed' })
            }
            return result
        },
    }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function listOf(names: readonly string[]): string {
    if (names.length <= 1) return names.join('')
    const shown = names.slice(0, 3)
    const more = names.length - shown.length
    return more > 0 ? `${shown.join(', ')} and ${count(more, 'other', 'others')}` : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`
}

function whyKept(kept: KeptFile): string {
    if (kept.reason === 'used') return `${kept.file.name} was kept: ${listOf(kept.documents ?? [])} linked to it since you were asked.`
    if (kept.reason === 'index-building') return `${kept.file.name} was kept: this graph is still being read. Try again in a moment.`
    if (kept.reason === 'offline') return `${kept.file.name} was kept: a file cannot be deleted while this device is offline.`
    return `${kept.file.name} could not be deleted. Try again.`
}

/** What a delete says: what went first, then what was kept and why. */
export function deletedFilesMessage(result: DeletedFiles): string {
    const said: string[] = []
    if (result.deleted.length > 0) said.push(result.deleted.length === 1 ? `Deleted ${result.deleted[0].name}.` : `Deleted ${result.deleted.length} files.`)
    if (result.kept.length === 1) said.push(whyKept(result.kept[0]))
    else if (result.kept.length > 1) {
        const used = result.kept.filter((kept) => kept.reason === 'used')
        if (used.length === result.kept.length) said.push(`${used.length} files were kept: documents linked to them since you were asked.`)
        else said.push(`${result.kept.length} files were kept. The first: ${whyKept(result.kept[0])}`)
    }
    return said.join(' ')
}

/** What the Library asks before deleting several files, and which of them each answer deletes. */
export interface DeleteQuestion extends FileDeleteQuestion {
    /** The files a confirm deletes with the box unticked: the ones nothing was seen to link to. */
    deletes: GraphFile[]
    /** The files ticking the box adds: the ones documents link to. */
    linked: GraphFile[]
}

/**
 * The question for deleting several files, from what the list knows of their uses (ADR 0227). The
 * files documents link to are left out unless the person ticks the box, which names how many and
 * says their links will show them as missing. `keptSentence` is how long a deleted file can be
 * restored, or that it cannot, worded for one file or several. The delete itself asks the graph
 * again about each file it is given.
 */
export function deleteQuestion(
    files: readonly GraphFile[],
    usage: FileUsage | null,
    keptSentence: (many: boolean) => string,
    holdings: ReadonlyMap<string, FileHoldings> = new Map(),
): DeleteQuestion {
    const title = files.length === 1 ? `Delete ${files[0].name || 'this file'}?` : `Delete ${files.length} files?`
    const none = { title, documents: [], warning: null, unlink: false, deletes: [], linked: [] }
    if (usage === null) {
        // Which of them documents link to is not known, so none can be left out: the person waits.
        return { ...none, lines: ['Where these files are used is not known yet, because this graph is still being read. Try again in a moment.'], confirm: null }
    }
    const isLinked = (file: GraphFile) => (usage.documents.get(file.id)?.length ?? 0) > 0 || usage.quickNotes.has(file.id)
    const linked = files.filter(isLinked)
    const deletes = files.filter((file) => !isLinked(file))
    const heldLines = (some: readonly GraphFile[]) => some.flatMap((file) => holdingLine(file.name || 'this file', holdings.get(file.id)) ?? [])
    const lines: string[] = []
    if (linked.length > 0) lines.push(linkedLine(linked, files.length))
    if (deletes.length > 0) lines.push(`${unusedSentence(deletes.length, files.length)} ${keptSentence(deletes.length > 1)}`, ...heldLines(deletes))
    if (usage.unchecked > 0) lines.push(uncheckedLine(usage.unchecked))
    const option = linked.length > 0 ? linkedOption(linked, deletes.length === 0, [linkedMissingLine(linked.length, keptSentence), ...heldLines(linked)]) : undefined
    return { ...none, lines, ...(option ? { option } : {}), deletes, linked, confirm: 'Delete' }
}

/** Protected documents this device could not read, and what that means for a file used only there. */
function uncheckedLine(unchecked: number): string {
    const where = unchecked === 1 ? 'A link in that protected document' : 'A link in one of those protected documents'
    return `${unchecked === 1 ? '1 protected document was' : `${unchecked} protected documents were`} not checked. ${where} to a file deleted here will show the file as missing.`
}

/** The files nothing links to, as the question says them. */
function unusedSentence(unused: number, all: number): string {
    if (unused < all) return `${count(unused, 'file is', 'files are')} not used anywhere.`
    return all === 1 ? 'No document uses this file.' : 'No document uses these files.'
}

/** The files documents link to, and that they stay unless the box is ticked. */
function linkedLine(linked: readonly GraphFile[], all: number): string {
    const one = linked.length === 1
    const names = namesSentence(linked.map((file) => file.name || 'a file'), { one: 'file', many: 'files' })
    if (linked.length === all) return `Documents link to ${one ? 'this file' : `all ${linked.length} of these files`}: ${names}. Tick the box to delete ${one ? 'it' : 'them'} anyway.`
    return `Documents link to ${names}, so ${one ? 'that file stays' : 'those files stay'} unless you tick the box.`
}

/** What ticking the box means for the linked files' links. */
function linkedMissingLine(linked: number, keptSentence: (many: boolean) => string): string {
    const one = linked === 1
    return `${one ? 'Its links' : 'Their links'} will show ${one ? 'the file' : 'the files'} as missing. ${keptSentence(!one)}`
}

/** The box that adds the linked files. `required`: nothing else would be deleted, so Delete waits for it. */
function linkedOption(linked: readonly GraphFile[], required: boolean, lines: string[]): NonNullable<DeleteQuestion['option']> {
    const label = linked.length === 1 ? `Also delete ${linked[0].name || 'the file'}` : `Also delete the ${linked.length} files that documents link to`
    return { label, lines, required }
}
