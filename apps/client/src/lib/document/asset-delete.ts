/**
 * The rule that decides what a trash click on an [[Asset Reference]] is allowed to do
 * (ADR 0054): remove the reference and destroy the bytes, or remove the reference alone.
 *
 * **Removing a reference is always safe** — it destroys nothing. Destroying the bytes needs
 * evidence, and the evidence has to hold for the whole [[Knowledge Graph]], not just the
 * document in front of the user:
 *
 *  1. the [[Derived Index]] can answer at all (a cold graph mid-build cannot),
 *  2. it reports no OTHER reference anywhere,
 *  3. no [[Protected Document]] this device can read holds one either. The index never holds a
 *     protected document, so each is read on its own, decrypted while the graph is unlocked. One
 *     that cannot be read (locked, another [[Member]]'s, or its stored text unreadable) is
 *     skipped and counted, and the dialog warns that it went unchecked. Refusing instead would
 *     make the delete unreachable whenever one is locked, and for good in a graph that holds
 *     someone else's, so the person decides, and
 *  4. on a [[Server Backend]], this device is provably at the relay's head — otherwise a
 *     reference another [[Member]] added may simply not have arrived yet.
 *
 * Each check is asked only when the ones before it passed: a reference used in three
 * documents never costs a round trip to the relay to learn what it already knows.
 *
 * Pure over injected answers, so the policy is unit-tested without an index, a socket, or a
 * mounted editor. The Command wires the real ones.
 */

import type { DocumentKind } from '#lib/storage/index.js'

import type { AssetUsage, AssetUsageDocument } from './index-db'
import { containsCipherFence } from './protection/fence-info'

/** Why the bytes are staying, when they are. */
export type AssetDeleteBlock =
    /** Another reference exists. The one case the user can act on: go and clear the others. */
    | 'used-elsewhere'
    /** The index has not finished deriving this graph, so it cannot be asked. */
    | 'index-building'
    /** A Server graph with no live relay connection: unseen references cannot be ruled out. */
    | 'offline'
    /** A Server graph whose replica is behind the relay for at least one document. */
    | 'behind'

export interface AssetDeletePlan {
    /** True when this delete may destroy the bytes as well as the reference. */
    deleteBytes: boolean
    /** Why not, when `deleteBytes` is false. */
    blockedBy?: AssetDeleteBlock
    /** Documents referencing this asset, concept-ordered. Empty when the count is unavailable. */
    documents: AssetUsageDocument[]
    /** References across the graph, including the one being removed. */
    references: number
    /**
     * Protected documents that went unchecked, present only when there are some: the dialog warns
     * that a reference inside one would be left broken. `lockedProtected` were locked on this
     * device (or another member's); `unreadProtected` had stored text that could not be read at
     * all (a failed read, or a synced document the relay could not confirm current).
     */
    lockedProtected?: number
    unreadProtected?: number
    /**
     * [[Quick Note]]s holding a reference, present only when there are some (ADR 0186). They are
     * counted in `references` and are in no document, so `documents` does not name them.
     */
    quickNotes?: number
}

/**
 * What the [[Protected Document]]s hold, read one by one: the index never holds them.
 * `references` and `documents` cover the ones that were read. `locked` counts those holding a
 * cipher fence this device cannot open now; `unread` those whose stored text could not be read.
 */
export interface ProtectedAssetUsage {
    references: number
    documents: AssetUsageDocument[]
    locked: number
    unread: number
}

/** Whether a [[Server Backend]] graph may destroy bytes right now. Always ready on a folder graph. */
export type AssetByteReadiness = { ready: true } | { ready: false; reason: 'offline' | 'behind' }

export interface AssetDeleteInputs {
    /** Count references, or `null` when the index cannot answer yet. */
    usage: () => Promise<AssetUsage | null>
    /**
     * References inside protected documents. Asked only once the index count says this is the
     * last reference, because it decrypts. Absent where a graph cannot hold protected content.
     */
    protectedUsage?: () => Promise<ProtectedAssetUsage>
    /** Ask only once the count says this is the last reference — it costs a round trip. */
    readiness: () => Promise<AssetByteReadiness>
    /**
     * How many references the delete itself accounts for. One for a trash click on a reference,
     * which removes it. None for a delete from a PDF's tab, where every reference stays behind.
     */
    ownReferences?: 0 | 1
    /**
     * How many [[Quick Note]]s reference the asset. The index holds no Quick Note, so the graph
     * answers from the notes it holds (`quickNoteReferences`). Absent, none are counted.
     */
    quickNoteReferences?: () => number
}

/** How many of `noteTexts` hold a reference to the asset `needles` name: one per note, however often it is written. */
export function quickNoteReferences(noteTexts: readonly string[], needles: readonly string[]): number {
    return noteTexts.filter((text) => needles.some((needle) => text.includes(needle))).length
}

/**
 * A count of zero is treated exactly like a count of one. Standing on a reference the index has
 * not ingested yet is ordinary — paste an image, change your mind, trash it, all inside the
 * index's debounce — and in both cases the count says the same thing that matters here: no
 * OTHER document holds this asset.
 */
type FoundUsage = Pick<AssetDeletePlan, 'documents' | 'references' | 'lockedProtected' | 'unreadProtected' | 'quickNotes'>

/** The index's count with the Quick Notes' added: a note is a reference no document holds. */
function countedWithNotes(usage: AssetUsage, quickNotes: (() => number) | undefined): FoundUsage {
    const inNotes = quickNotes?.() ?? 0
    return {
        documents: usage.documents,
        references: usage.references + inNotes,
        ...(inNotes > 0 ? { quickNotes: inNotes } : {}),
    }
}

export async function planAssetDelete(inputs: AssetDeleteInputs): Promise<AssetDeletePlan> {
    const usage = await inputs.usage()
    if (!usage) return { deleteBytes: false, blockedBy: 'index-building', documents: [], references: 0 }

    let found = countedWithNotes(usage, inputs.quickNoteReferences)
    const allowed = inputs.ownReferences ?? 1
    if (found.references > allowed) return { deleteBytes: false, blockedBy: 'used-elsewhere', ...found }

    if (inputs.protectedUsage) {
        const hidden = await inputs.protectedUsage()
        // Summed, not maxed: standing on a reference in an ordinary page, one more in a protected
        // page is another use; standing inside a protected page, the index has none and the
        // document's own plaintext holds the one being removed. What was read counts even when
        // other documents went unchecked: a known reference refuses the delete outright.
        found = {
            ...found,
            documents: [...found.documents, ...hidden.documents],
            references: found.references + hidden.references,
            ...(hidden.locked > 0 ? { lockedProtected: hidden.locked } : {}),
            ...(hidden.unread > 0 ? { unreadProtected: hidden.unread } : {}),
        }
        if (found.references > allowed) return { deleteBytes: false, blockedBy: 'used-elsewhere', ...found }
    }

    const readiness = await inputs.readiness()
    if (!readiness.ready) return { deleteBytes: false, blockedBy: readiness.reason, ...found }

    return { deleteBytes: true, ...found }
}

/** Why a person's delete of a file cannot go ahead just now. */
export type FileDeleteBlock =
    /** The index has not finished, and the delete could not be undone: where the file is used must be known first. */
    | 'index-building'
    /** A synced graph with no connection: the Sync Server does the delete. */
    | 'offline'

/**
 * What a delete a person asks for may do (ADR 0227). A file that documents link to can be deleted:
 * the references are left as they are and show the file as missing, and restoring the file makes
 * them work again. So, unlike {@link AssetDeletePlan}, a link is never a refusal. It is what the
 * question says before the person confirms.
 */
export interface FileDeletePlan {
    /** The delete may go ahead once the person confirms it. */
    allowed: boolean
    blockedBy?: FileDeleteBlock
    /** Where the file is used is known. False while a synced graph's index is still being built. */
    usageKnown: boolean
    /** Documents that reference the file, the one a reference is being deleted from included. */
    documents: AssetUsageDocument[]
    /** References across the graph, including the one the delete accounts for. */
    references: number
    /** Quick Notes that reference the file, present only when there are some. */
    quickNotes?: number
    lockedProtected?: number
    unreadProtected?: number
    /**
     * References beyond the ones the delete accounts for: each will show the file as missing. Always
     * false while the usage is not known, since nothing was found.
     */
    linked: boolean
}

export interface FileDeleteInputs {
    /** Count references, or `null` when the index cannot answer yet. */
    usage: () => Promise<AssetUsage | null>
    /** References inside protected documents, which the index never holds. */
    protectedUsage?: () => Promise<ProtectedAssetUsage>
    /** Whether the graph can delete bytes now. Only being offline refuses a person's delete. */
    readiness: () => Promise<AssetByteReadiness>
    /** One for the trash on a reference, which removes that reference. None for a delete of the file itself. */
    ownReferences?: 0 | 1
    quickNoteReferences?: () => number
    /**
     * The delete cannot be undone: a folder graph, or a synced graph that keeps nothing. Such a delete
     * waits for the index, so the question can name every document the file is used in.
     */
    permanent: boolean
}

/**
 * The plan for a delete a person asked for (ADR 0227): every check {@link planAssetDelete} makes is
 * made and reported, and only two refuse. Being offline on a synced graph, because the server does
 * the delete. And, for a delete that cannot be undone, an index still being built, because the
 * person must be told which documents will show the file as missing before it goes for good. A
 * synced graph that keeps deleted files lets the delete go while the index builds, and says where
 * the file is used is not known.
 *
 * A device that has not caught up with the Sync Server is not refused: a reference it has not seen
 * yet shows the file as missing, like any other, and the file can be restored.
 */
export async function planFileDelete(inputs: FileDeleteInputs): Promise<FileDeletePlan> {
    const usage = await inputs.usage()
    if (!usage && inputs.permanent) return { allowed: false, blockedBy: 'index-building', usageKnown: false, documents: [], references: 0, linked: false }

    let found: FoundUsage = usage ? countedWithNotes(usage, inputs.quickNoteReferences) : countedWithNotes({ references: 0, documents: [] }, inputs.quickNoteReferences)
    if (inputs.protectedUsage) {
        const hidden = await inputs.protectedUsage()
        found = {
            ...found,
            documents: [...found.documents, ...hidden.documents],
            references: found.references + hidden.references,
            ...(hidden.locked > 0 ? { lockedProtected: hidden.locked } : {}),
            ...(hidden.unread > 0 ? { unreadProtected: hidden.unread } : {}),
        }
    }
    const usageKnown = usage !== null
    const linked = found.references > (inputs.ownReferences ?? 0)
    const readiness = await inputs.readiness()
    const offline = !readiness.ready && readiness.reason === 'offline'
    return { allowed: !offline, ...(offline ? { blockedBy: 'offline' as const } : {}), usageKnown, ...found, linked }
}

/** Occurrences of any needle in `text`, each needle counted separately and non-overlapping. */
function occurrencesOf(text: string, needles: readonly string[]): number {
    let n = 0
    for (const needle of needles) {
        for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) n += 1
    }
    return n
}

/**
 * References to an asset inside the documents the [[Derived Index]] flags as protected, which it
 * holds no text of. Each document's stored text is read as a batch, without opening it, and:
 *
 * - holding a cipher fence, it goes through `readProtected` (the plaintext of its fences, or null
 *   when this device cannot read it now), and only that plaintext is searched: the rest of the
 *   text is in the index's blocks and already counted. One that will not open is `locked`;
 * - holding text but no fence, it is plaintext the index has not caught up with (protection was
 *   just removed), and it is searched as it is;
 * - empty, or not read at all, it is `unread`. The index says it holds protected content, so an
 *   empty answer is a failed read or a document still arriving, never "no references".
 *
 * References found in the documents that were read are reported whatever happened to the others.
 */
export async function protectedAssetUsage(
    documents: readonly { concept: string; kind: DocumentKind }[],
    needles: readonly string[],
    deps: {
        /**
         * Commits pending protected edits first: the projection encrypts on a debounce, so an
         * image pasted into a protected page moments ago is otherwise not in its stored text.
         */
        settle?: () => Promise<void>
        /** Each concept's stored text, or null when it could not be read and confirmed current. */
        readStored(concepts: readonly string[]): Promise<ReadonlyMap<string, string | null>>
        readProtected?: (text: string) => Promise<string | null>
    },
): Promise<ProtectedAssetUsage> {
    const usage: ProtectedAssetUsage = { references: 0, documents: [], locked: 0, unread: 0 }
    if (documents.length === 0) return usage
    const distinct = [...new Set(needles)].filter((n) => n.length > 0)
    await deps.settle?.()
    const stored = await deps.readStored(documents.map((d) => d.concept)).catch(() => new Map<string, string | null>())
    for (const { concept, kind } of documents) {
        const text = stored.get(concept) ?? null
        if (text === null || text.trim() === '') {
            usage.unread += 1
            continue
        }
        const searched = containsCipherFence(text) ? ((await deps.readProtected?.(text).catch(() => null)) ?? null) : text
        if (searched === null) {
            usage.locked += 1
            continue
        }
        const n = occurrencesOf(searched, distinct)
        if (n === 0) continue
        usage.references += n
        usage.documents.push({ concept, kind, references: n })
    }
    return usage
}

/**
 * The forms an asset's identity can appear as in document text. The identities both backends
 * mint need no encoding — a kebab slug plus hex, or a uuid — but an asset carried in by
 * [[Import]] can, and a reference is written percent-encoded when it does. Both are checked,
 * for the same reason the [[Orphaned Asset]] scanners check both: a missed match here costs data.
 */
export function assetUsageNeedles(assetId: string): string[] {
    const encoded = encodeURIComponent(assetId)
    return encoded === assetId ? [assetId] : [assetId, encoded]
}
