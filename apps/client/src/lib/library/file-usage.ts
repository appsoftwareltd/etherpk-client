/**
 * Which documents use each file of a graph: the [[Library]]'s Used in, and what its Not used
 * filter means.
 *
 * A use is an [[Asset Reference]] in a document (a drawing's image is one) or in a [[Quick
 * Note]]. A [[Deleted Document]] and an earlier version are not read, so neither is a use. A
 * [[Protected Document]] counts when this device can read it now. One it cannot read (locked, or
 * another member's) is counted in `unchecked`, so the Library can say that Not used was decided
 * without it.
 *
 * References are counted by the Asset they resolve to, never by how they are written: on a synced
 * graph two references with different names can hold one id. `identify` is the backend's rule for
 * that (the file name on a folder, the id on a synced graph).
 *
 * Pure: listings in, a map out.
 */

import type { GraphFile } from '#lib/storage/graph-files.js'
import { referencedAssetNames } from '#lib/storage/synced/mirror-assets.js'

/** One document that references a file. */
export interface FileUse {
    concept: string
    kind: 'page' | 'journal'
    /** The document is a Protected Document, read through the graph's protection session. */
    protected?: true
}

/** A document and the asset file names its text references. */
export interface ReferencingDocument {
    concept: string
    kind: 'page' | 'journal'
    names: readonly string[]
}

export interface FileUsageInput {
    files: readonly GraphFile[]
    /** The Asset identity a reference names on this backend, or null for one that names none. */
    identify(ref: string): string | null
    /** The documents the index holds that reference a file. */
    documents: readonly ReferencingDocument[]
    /** The Protected Documents this device could read, with what each references. */
    protectedDocuments?: readonly ReferencingDocument[]
    /** How many Protected Documents could not be read. */
    unchecked?: number
    /** The text of every Quick Note the graph holds. */
    noteTexts?: readonly string[]
}

export interface FileUsage {
    /** The documents that use each file, by the file's id, in concept order. A file with none has no entry. */
    documents: ReadonlyMap<string, readonly FileUse[]>
    /** How many Quick Notes reference each file, by the file's id. */
    quickNotes: ReadonlyMap<string, number>
    /** Protected Documents that were not read: a file used only in one of them reads as not used. */
    unchecked: number
}

/** The usage of every file in `files`. A reference to a file the graph does not hold is left out. */
export function collectFileUsage(input: FileUsageInput): FileUsage {
    const held = new Set(input.files.map((file) => file.id))
    const idOf = (name: string): string | null => {
        // The name as a document would write it: `identify` reads a reference, so it decodes.
        const id = input.identify(`../assets/${encodeURIComponent(name)}`)
        return id !== null && held.has(id) ? id : null
    }

    const documents = new Map<string, FileUse[]>()
    const note = (document: ReferencingDocument, isProtected: boolean) => {
        const ids = new Set(document.names.map(idOf).filter((id): id is string => id !== null))
        for (const id of ids) {
            const uses = documents.get(id) ?? []
            // A document the index and the protection session both answered for is one use.
            if (uses.some((use) => use.concept === document.concept)) continue
            uses.push({ concept: document.concept, kind: document.kind, ...(isProtected ? { protected: true as const } : {}) })
            documents.set(id, uses)
        }
    }
    for (const document of input.documents) note(document, false)
    for (const document of input.protectedDocuments ?? []) note(document, true)
    for (const uses of documents.values()) uses.sort((a, b) => a.concept.localeCompare(b.concept))

    const quickNotes = new Map<string, number>()
    for (const text of input.noteTexts ?? []) {
        // One for each note, however often the note writes the reference.
        const ids = new Set(referencedAssetNames(text).map(idOf).filter((id): id is string => id !== null))
        for (const id of ids) quickNotes.set(id, (quickNotes.get(id) ?? 0) + 1)
    }

    return { documents, quickNotes, unchecked: input.unchecked ?? 0 }
}

/** How many places use a file: its documents, and one more when any Quick Note does. */
export function useCount(usage: FileUsage, fileId: string): number {
    return (usage.documents.get(fileId)?.length ?? 0) + (usage.quickNotes.has(fileId) ? 1 : 0)
}

/** Whether nothing this device could read uses a file. */
export function isUnused(usage: FileUsage, fileId: string): boolean {
    return useCount(usage, fileId) === 0
}

/** What a row says under Used in: "3 documents", "1 document and Quick notes", "Quick notes", or "Not used". */
export function usedInLabel(usage: FileUsage, fileId: string): string {
    const documents = usage.documents.get(fileId)?.length ?? 0
    const notes = usage.quickNotes.has(fileId)
    if (documents === 0) return notes ? 'Quick notes' : 'Not used'
    const said = `${documents} ${documents === 1 ? 'document' : 'documents'}`
    return notes ? `${said} and Quick notes` : said
}
