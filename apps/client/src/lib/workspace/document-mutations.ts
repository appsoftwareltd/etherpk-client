/**
 * Workspace policy for renaming and deleting documents.
 *
 * Both storage backends expose the same mutation seam. Keeping the orchestration here makes the
 * Svelte workspace responsible for dialog state while this framework-free controller owns the
 * cross-service consequences: favourites, bookmarks, recents and open Views follow the document
 * mutation. A rename moves them to the new name; a delete removes the document's own entries
 * (ADR 0036 §4, amended 2026-11-03), and leaves the Views about its concept, which need no page.
 *
 * Views about a concept follow a rename of it too: any kind registered with `conceptTarget`, such
 * as a [[Kanban Board]] (ADR 0113) or a [[Map View]] (ADR 0118). State an extension keeps under a
 * concept's name follows through the `concept:renamed` Event, reported before the Views move.
 */
import { MIND_MAP_KIND } from '#lib/document/mind-map/mind-map-kind.js'
import { deleteOutcomeSentence } from '#lib/sync/version-history/kept-copy.js'
import type { RenameLinkStrategy, RenameOptions, RenamePlan, RenameResult } from '#lib/storage/rename.js'
import { renameSteps } from '#lib/storage/rename.js'
import { type DbBacklinkGroup, referencedInBody } from '#lib/document/index-db.js'
import { reachedWithin } from '#lib/reached-within.js'
import { cascadeFor, isScopedBy, movedConcept } from '#lib/document/wikilink/rename.js'
import { parseViewKey } from '#lib/layout/view-ref.js'
import { conceptKey } from '#lib/storage/fs/identity.js'

interface DocumentMutationStore {
    planRename(from: string, to: string, referencingDocuments?: number): Promise<RenamePlan>
    renamePage(from: string, to: string, options: RenameOptions): Promise<RenameResult>
    deleteDocument(concept: string): Promise<void>
    /**
     * The registry: each document's title and aliases, for the names a delete forgets. Both
     * backends have it; absent (a test's stand-in), a delete forgets only the name it was given.
     */
    listDocuments?(): readonly { concept: string; aliases: readonly string[] }[]
}

interface DocumentMutationIndex {
    backlinks(concept: string): Promise<readonly Pick<DbBacklinkGroup, 'refs' | 'sourceConcept' | 'bodyNames'>[]>
    /** Resolves once every change the index has seen is in it (`RemoteGraphIndex.settled`). */
    settled?(): Promise<void>
}

/** One source document's backlinks, as a rename reads them. */
type MutationBacklinkGroup = Pick<DbBacklinkGroup, 'refs' | 'sourceConcept' | 'bodyNames'>

/**
 * How long a rename waits for the [[Derived Index]] to take in the changes it has already seen
 * before asking it which documents link to a name. The index trails the store by a debounce and an
 * ingest, and by a whole rebuild after a change to the graph's names. Asked too early it leaves out
 * documents that link by the name, and a synced rewrite reads only the documents it names.
 */
export const INDEX_CATCH_UP_MS = 10_000

/**
 * How long a rename's preview waits for the index before showing what it has. The preview is
 * redrawn as a name is typed and only informs: the rename itself plans again and waits the full
 * {@link INDEX_CATCH_UP_MS}, so a figure a moment stale here changes nothing that is written.
 */
export const PREVIEW_CATCH_UP_MS = 1_500

interface DocumentMutationLayout {
    closeView(view: { kind: string; target: string }): void
    /**
     * Show `to` in the place of the open View `from`: its seat in its strip, its pin, its place in
     * front and the keyboard (`LayoutController.replaceView`). A no-op when `from` is not open.
     */
    replaceView(from: { kind: string; target: string }, to: { kind: string; target: string }): void
    isOpen(view: { kind: string; target: string }): boolean
    /** The arrangement, for the Views open in it. */
    serialize(): {
        model: { regions: Record<string, { panes: { id: string; views: { panelId: string }[]; activePanelId: string | null }[] }> }
    }
}

/** Every document View open anywhere, by target - Drafts included, which is the point. */
function openDocumentTargets(layout: DocumentMutationLayout): string[] {
    const out: string[] = []
    for (const region of Object.values(layout.serialize().model.regions)) {
        for (const pane of region.panes) {
            for (const v of pane.views) {
                const ref = parseViewKey(v.panelId)
                if (ref.kind === 'document') out.push(ref.target)
            }
        }
    }
    return out
}

/** An open View about a concept, a [[Kanban Board]] or a [[Map View]]: its kind and concept. */
interface OpenConceptView {
    kind: string
    target: string
}

/** Every View about a concept open anywhere, read before a rename moves anything. */
function openConceptViews(layout: DocumentMutationLayout, followsConcept: (kind: string) => boolean): OpenConceptView[] {
    const out: OpenConceptView[] = []
    for (const region of Object.values(layout.serialize().model.regions)) {
        for (const pane of region.panes) {
            for (const v of pane.views) {
                const ref = parseViewKey(v.panelId)
                if (followsConcept(ref.kind)) out.push({ kind: ref.kind, target: ref.target })
            }
        }
    }
    return out
}

/**
 * Re-key each View in `views` whose concept `moved` names a new name for (ADR 0113): the View
 * is retitled in place, keeping its seat in its strip, and one at the front stays at the front
 * (`replaceView`). Extensions hear the rename first (`conceptRenamed`), so a View that starts from
 * state its extension keeps under the old name (a Kanban Board's) finds it handed over.
 */
function moveConceptViews(layout: DocumentMutationLayout, views: readonly OpenConceptView[], moved: (concept: string) => string | undefined): void {
    for (const view of views) {
        const to = moved(view.target)
        if (to === undefined || to === view.target) continue
        layout.replaceView({ kind: view.kind, target: view.target }, { kind: view.kind, target: to })
    }
}

/**
 * Re-key the document View `from` to `to` (ADR 0065): the tab keeps its seat in its strip, its pin,
 * its place in front of its Pane and the keyboard. A rename never navigates. A View that is not
 * open is left alone.
 */
function rekeyDocument(layout: DocumentMutationLayout, from: string, to: string): void {
    // The page's own tab, and its map's ([[Mind Map]], ADR 0238), which is a View of the same page.
    for (const kind of PAGE_VIEW_KINDS) layout.replaceView({ kind, target: from }, { kind, target: to })
}

/** The kinds of View that show one page whole, and so are renamed and closed with it. */
const PAGE_VIEW_KINDS = ['document', MIND_MAP_KIND] as const

interface DocumentMutationRecents {
    forget(concept: string): void
    rename(from: string, to: string): void
}

/** The person's lists that follow a rename or a delete through their own writes. */
export type RenamedList = 'favourites' | 'bookmarks'

/** What a list was following when its write was refused. */
export type ListMutation = 'rename' | 'delete'

export interface DocumentMutationDependencies {
    store(): DocumentMutationStore | undefined
    index(): DocumentMutationIndex | undefined
    layout(): DocumentMutationLayout | undefined
    recents(): DocumentMutationRecents | null
    renameFavourite(from: string, to: string): Promise<void>
    /** A [[Bookmark]] follows its document through a rename, as a favourite does (ADR 0159). */
    renameBookmarks?(from: string, to: string): Promise<void>
    /**
     * A deleted document leaves the person's [[Favourite]]s, by any of `names` (its title and its
     * aliases); the Views about its concept stay (ADR 0036 §4, amended 2026-11-03).
     */
    forgetFavourites?(names: readonly string[]): Promise<void>
    /** A deleted document's [[Bookmark]]s go with it, by any of `names`. */
    forgetBookmarks?(names: readonly string[]): Promise<void>
    /**
     * One of the person's lists could not follow a rename or a delete: its write was refused (a
     * folder graph's file could not be written, say). Told once per list per mutation. Everything
     * else the mutation does still happens, since the document itself has already moved or gone.
     * Absent, it is logged.
     */
    listUpdateFailed?(list: RenamedList, error: unknown, mutation: ListMutation): void
    /**
     * A rename made on this Client: rewrite the moved concepts in every Member's own lists on a
     * synced graph (ADR 0159), in the order given. Not called when following a rename made
     * elsewhere: the Client that made it did this, and each of the person's devices follows the
     * rename for its own list.
     */
    renameInMemberLists?(moves: readonly { from: string; to: string }[]): void
    /**
     * A delete made on this Client: remove the document, by any of `names`, from every Member's own
     * lists on a synced graph, as a rename moves it in them (ADR 0159). Not called for a delete
     * made elsewhere: the Client that made it did this.
     */
    forgetInMemberLists?(names: readonly string[]): void
    /**
     * Whether an open View of `kind` is about a concept and follows it through a rename: a kind
     * registered with `conceptTarget`, a Kanban Board or a Map View.
     */
    followsConcept?(kind: string): boolean
    /**
     * A concept moved: told once for each concept that moved, before any View about one follows
     * it. The workspace emits it as the `concept:renamed` Event (ADR 0121), so an extension
     * keeping state under the old name hands it over first.
     *
     * Each concept is told under the exact name it lives on as (a scoped page that landed on
     * another document's alias takes that document's title), so a listener moves what it keeps by
     * exact name and never applies the cascade rule itself. The concepts scoped by the renamed one
     * come first and the renamed one last: a listener applying them in turn then moves each thing
     * once, even when the new name is one the old name scopes (`Acme` to `[[Acme]] Archive`).
     */
    conceptRenamed?(from: string, to: string): void
    /**
     * A rename is beginning that may leave names nothing answers to: one made here that updates the
     * links, the scoped documents it carries included, or one followed from another device. Returns
     * what records each name it moves as a [[Former Name]] on this device, so a history entry under
     * it still reaches the page (`navigation/former-names.ts`). Asked before the store renames, and
     * told once it has: renames followed from another device in between are newer. A rename that
     * kept the old name as an alias asks nothing: the alias answers to the old name.
     */
    formerNames?(): (from: string, to: string) => void
}

/**
 * The exact confirmation copy for a document removal. `keptDays` is how long a synced graph keeps
 * a [[Deleted Document]] (ADR 0184): absent on a Folder graph, `unknown` while it is being read.
 */
export function deleteDocumentMessage(concept: string, references: number | null, keptDays?: number | 'unknown'): string {
    const links =
        references === null || references === 0
            ? 'Nothing links to it.'
            : `${references} ${references === 1 ? 'document links' : 'documents link'} to it - those links will show as not-yet-created.`
    return `"${concept}" will be removed. ${links} ${deleteOutcomeSentence(keptDays)}`
}

/**
 * Why a document a publication names under `includes:` (ADR 0082) is not deleted: a site
 * would silently lose its footer or scripts, and the publication page would still name a page
 * that no longer exists. The include reference is the thing to remove first, and this says where.
 */
export function deleteRefusedAsIncludeMessage(concept: string, publications: readonly string[]): string {
    const several = publications.length > 1
    const names = several ? `${publications.slice(0, -1).join(', ')} and ${publications[publications.length - 1]}` : publications[0]
    return `"${concept}" is used as an include by the ${several ? 'publications' : 'publication'} ${names}, so it cannot be deleted. Remove it from ${several ? "those publications'" : "that publication's"} includes in Settings → Publish, then delete it.`
}

/** Report every non-trivial effect of a completed rename. */
export function renameDocumentSummary(result: RenameResult): string {
    // A renamed alias leaves the page's title as it was (ADR 0065, amended 2026-10-04).
    const parts = [result.aliasOf === null ? `Renamed to "${result.concept}"` : `"${result.aliasOf}" now answers to "${result.concept}"`]
    if (result.cascaded > 0) {
        parts.push(
            `${result.cascaded} scoped ${result.cascaded === 1 ? 'document' : 'documents'} renamed`,
        )
    }
    if (result.merged > 0) parts.push(`${result.merged} merged`)
    if (result.rewritten > 0) {
        parts.push(
            `${result.rewritten} ${result.rewritten === 1 ? 'document' : 'documents'} updated`,
        )
    }
    // Scoped aliases the cascade carried along (ADR 0038, amended 2026-10-03). A renamed alias's
    // page is the first part's, so it is not counted again here.
    const aliasHolders = result.aliasesRewritten.filter(
        (holder) => result.aliasOf === null || conceptKey(holder) !== conceptKey(result.aliasOf),
    ).length
    if (aliasHolders > 0) {
        parts.push(`aliases updated in ${aliasHolders} ${aliasHolders === 1 ? 'document' : 'documents'}`)
    }
    return `${parts.join(', ')}.`
}

export function createDocumentMutationController(dependencies: DocumentMutationDependencies) {
    const followsConcept = (kind: string) => dependencies.followsConcept?.(kind) ?? false
    const conceptViewsOf = (layout: DocumentMutationLayout | undefined) => (layout ? openConceptViews(layout, followsConcept) : [])

    /** Whether the index has taken in every change it has seen, waiting up to `waitMs`. */
    async function indexCaughtUp(index: DocumentMutationIndex, waitMs: number): Promise<boolean> {
        return index.settled ? reachedWithin(index.settled(), waitMs) : true
    }

    /**
     * The index's backlinks for `concept` once it has taken in every change it has seen, or null
     * when there is no index or it has not caught up within {@link INDEX_CATCH_UP_MS}. Null is "the
     * index cannot say", never "nothing links here": each caller decides what not knowing means.
     * For what is written, or decided, from the answer.
     */
    async function backlinksCaughtUp(concept: string): Promise<readonly MutationBacklinkGroup[] | null> {
        const index = dependencies.index()
        if (!index || !(await indexCaughtUp(index, INDEX_CATCH_UP_MS))) return null
        return index.backlinks(concept)
    }

    /**
     * The index's backlinks for `concept` for a preview: after at most {@link PREVIEW_CATCH_UP_MS}
     * of waiting for it to catch up, as it stands. Null when there is no index.
     */
    async function previewBacklinks(concept: string): Promise<readonly MutationBacklinkGroup[] | null> {
        const index = dependencies.index()
        if (!index) return null
        await indexCaughtUp(index, PREVIEW_CATCH_UP_MS)
        return index.backlinks(concept)
    }

    /**
     * The documents whose BODY links to `name` by that very name: the page's other names share its
     * backlinks, and the rewrite leaves them be. A document that only names it in its title, one
     * scoped by it (ADR 0083), is the cascade's to report, not this list's.
     */
    function bodyReferences(groups: readonly MutationBacklinkGroup[], name: string): string[] {
        return groups.filter((group) => referencedInBody(group, name)).map((group) => group.sourceConcept)
    }

    /**
     * The documents a rewrite of `concept` has to read, through the derived index: reading every
     * source document here was visibly slow on large graphs, while the index already owns the same
     * relationship. Undefined when the index cannot say: the store then reads every document,
     * which is slower and misses none.
     */
    async function referencingDocuments(concept: string): Promise<string[] | undefined> {
        const groups = await backlinksCaughtUp(concept)
        return groups ? bodyReferences(groups, concept) : undefined
    }

    /** The preview's "N documents link to X". Undefined without an index: the store counts. */
    async function referenceCount(concept: string): Promise<number | undefined> {
        const groups = await previewBacklinks(concept)
        return groups ? bodyReferences(groups, concept).length : undefined
    }

    /**
     * Move the person's Favourites and Bookmarks along `moves`, in order. A write that is refused is
     * reported once per list (`listUpdateFailed`), and every other move is still made, in both
     * lists: by now the document has been renamed, and a list that could not follow must not leave
     * the rest of the rename (open tabs, recents, other Members' lists, extensions) undone.
     */
    async function moveLists(moves: readonly { from: string; to: string }[]): Promise<void> {
        await writeLists('rename', async (write) => {
            for (const { from, to } of moves) {
                await write('favourites', () => dependencies.renameFavourite(from, to))
                await write('bookmarks', () => dependencies.renameBookmarks?.(from, to))
            }
        })
    }

    /**
     * Run `writes`, each list's through `write`, which keeps the first refusal per list and goes
     * on: a list that could not follow must not leave the other list, or the rest of the mutation,
     * undone. Each refused list is then reported once (`listUpdateFailed`).
     */
    async function writeLists(
        mutation: ListMutation,
        writes: (write: (list: RenamedList, run: () => Promise<void> | undefined) => Promise<void>) => Promise<void>,
    ): Promise<void> {
        const failed = new Map<RenamedList, unknown>()
        await writes(async (list, run) => {
            try {
                await run()
            } catch (error) {
                if (!failed.has(list)) failed.set(list, error)
            }
        })
        for (const [list, error] of failed) {
            if (dependencies.listUpdateFailed) dependencies.listUpdateFailed(list, error, mutation)
            else console.warn(`[${mutation}] the ${list} did not follow the ${mutation}`, error)
        }
    }

    /**
     * Every name `concept`'s document answers to, its title first and then its aliases, read from
     * the registry. Just `concept` when the registry does not list it (or cannot be read).
     */
    function namesOf(store: DocumentMutationStore, concept: string): string[] {
        const key = conceptKey(concept)
        const entry = store.listDocuments?.().find((candidate) => conceptKey(candidate.concept) === key)
        return entry ? [entry.concept, ...entry.aliases] : [concept]
    }

    /**
     * Report each concept in `moves` that moved, once each, then `from` itself as the last
     * (`conceptRenamed`). `moves` may name a concept twice, in any case, or name `from`.
     */
    function reportMoves(moves: Iterable<readonly [string, string | undefined]>, from: string, to: string): void {
        const told = new Set([conceptKey(from)])
        for (const [movedFrom, movedTo] of moves) {
            if (movedTo === undefined || movedTo === movedFrom || told.has(conceptKey(movedFrom))) continue
            told.add(conceptKey(movedFrom))
            dependencies.conceptRenamed?.(movedFrom, movedTo)
        }
        if (from !== to) dependencies.conceptRenamed?.(from, to)
    }

    /**
     * What records the [[Former Name]]s a rename leaves, begun before the store renames
     * (`formerNames`). A rename that keeps the old name as an alias leaves none.
     */
    function beginFormerNames(strategy: RenameLinkStrategy): (moves: readonly { from: string; to: string }[]) => void {
        const record = strategy === 'rewrite' ? dependencies.formerNames?.() : undefined
        return (moves) => {
            for (const { from, to } of moves) if (from !== to) record?.(from, to)
        }
    }

    return {
        referenceCount,
        backlinksCaughtUp,
        previewBacklinks,

        async planRename(concept: string, candidate: string): Promise<RenamePlan | null> {
            const store = dependencies.store()
            if (!store) return null
            return store.planRename(concept, candidate, await referenceCount(concept))
        },

        /**
         * Delete a document: the store first, then what is keyed by its name on this Client. The
         * document's favourites and the bookmarks into it go, by its title and every alias, from
         * this person's lists and every Member's (ADR 0036 §4, amended 2026-11-03): a favourite left
         * behind would open a [[Draft]] over a name nothing answers to. Views about its concept, a
         * Kanban board or a Map View, stay open and favourited: they work without a page. Delete
         * has no undo (ADR 0039), so nothing is kept to restore.
         */
        async delete(concept: string): Promise<boolean> {
            const store = dependencies.store()
            if (!store) return false
            // Read before the delete, which takes the document out of the registry.
            const names = namesOf(store, concept)
            await store.deleteDocument(concept)
            for (const kind of PAGE_VIEW_KINDS) dependencies.layout()?.closeView({ kind, target: concept })
            dependencies.recents()?.forget(concept)
            await writeLists('delete', async (write) => {
                await write('favourites', () => dependencies.forgetFavourites?.(names))
                await write('bookmarks', () => dependencies.forgetBookmarks?.(names))
            })
            dependencies.forgetInMemberLists?.(names)
            return true
        },

        async rename(
            concept: string,
            given: RenamePlan | null,
            next: string,
            strategy: RenameLinkStrategy,
        ): Promise<RenameResult> {
            const store = dependencies.store()
            if (!store) throw new Error('No document store is available for rename.')
            const layout = dependencies.layout()
            // The dialog hands over its last preview, which is missing when the preview failed or
            // had not arrived. Planned here instead, so the scoped documents the rename moves are
            // still known, and an extension still hears of each one; a plan that cannot be made
            // leaves only the open ones known, as before.
            const plan = given ?? (await store.planRename(concept, next, await referenceCount(concept)).catch(() => null))

            // A rename never navigates (ADR 0065): it changes neither which documents are open
            // nor which is in front. Every open View of a document the rename moves - the one
            // named, and the cascade beneath it - is re-keyed to its new name in place, and one
            // that was the front tab of its Pane stays in front. Read before the store moves
            // anything, since afterwards the old names are gone. The `from` names come from the
            // plan, which may be the dialog's last preview - Rename confirmed inside the preview
            // debounce hands over one computed for the unchanged name - but the cascade SET
            // depends only on `from`, so it still says which documents move; the `to` names
            // are recomputed.
            // The plan's cascade covers documents; an open [[Draft]] over a pageless concept
            // scoped by this one is in neither registry nor index, and follows too - it holds
            // nothing (content would have promoted it), so re-keying it is lossless.
            const steps = plan ? renameSteps(plan) : []
            const openScoped = layout ? openDocumentTargets(layout).filter((t) => isScopedBy(t, concept)) : []
            const froms = [...new Set([concept, ...steps.map((s) => s.from), ...openScoped])]
            const conceptViews = conceptViewsOf(layout)

            // The index says which documents the rewrite has to read; the store brings those
            // current before it splices and refuses if one cannot be (ADR 0038, note of
            // 2026-09-20). Without an index the store reads every document instead.
            const referencing = strategy === 'rewrite' ? await referencingDocuments(concept) : undefined
            const recordFormerNames = beginFormerNames(strategy)
            const result = await store.renamePage(concept, next, { strategy, referencing })
            // Any change of spelling counts, a change of case alone included: the key is the same
            // then, but the store has retired the document open under the old spelling, so a View
            // left on it would keep showing the old name over a handle nothing writes through.
            const renamed = result.concept !== concept
            const renamedTo = new Map<string, string>([[concept, result.concept]])
            if (renamed) {
                for (const step of cascadeFor(froms, concept, result.concept)) renamedTo.set(step.from, step.to)
                // A cascaded document that landed on another document's alias lives on under THAT
                // document's title; the plan knows (`into`), and can be trusted when it is the one
                // the result came from rather than a stale preview.
                if (plan && conceptKey(plan.direct.into) === conceptKey(result.concept)) {
                    for (const step of steps) if (step.into !== step.to) renamedTo.set(step.from, step.into)
                }
            }
            // Favourites and bookmarks follow every document the rename moved, the scoped ones
            // first and the renamed one last, the order `reportMoves` uses: applied in turn, each
            // entry moves once even when the new name is one the old name scopes.
            const listMoves = [...renamedTo]
                .filter(([from, to]) => from !== concept && from !== to)
                .map(([from, to]) => ({ from, to }))
            listMoves.push({ from: concept, to: result.concept })
            // Before anything else is awaited: what is recorded here is older than whatever follows.
            recordFormerNames(listMoves)
            await moveLists(listMoves)
            dependencies.renameInMemberLists?.(listMoves)
            dependencies.recents()?.rename(concept, result.concept)

            if (!renamed) return result
            for (const from of froms) {
                const to = renamedTo.get(from)
                if (!to || to === from) continue
                if (layout) rekeyDocument(layout, from, to)
            }
            // Where a concept the rename moved lives on: one planned or open under the name
            // `renamedTo` gives it, any other one the renamed concept scopes by the cascade rule
            // (a View over a pageless concept, which no plan names). Extensions hear each one, a
            // View's included, under the name its View moves to.
            const moved = (target: string) => {
                for (const [from, to] of renamedTo) if (conceptKey(from) === conceptKey(target)) return to
                return movedConcept(target, concept, result.concept)
            }
            reportMoves([...renamedTo, ...conceptViews.map((view) => [view.target, moved(view.target)] as const)], concept, result.concept)
            if (layout) moveConceptViews(layout, conceptViews, moved)
            return result
        },

        /**
         * The only link naming a pageless concept was edited, so the concept has moved with it
         * and nothing was asked (ADR 0065). Whatever was keyed by the old name - an open
         * [[Draft]] over it or over a concept scoped by it, its favourite, its recents entry -
         * follows, exactly as a confirmed rename would carry it: a Draft has nothing to stand on
         * once the link that defined its concept says something else.
         */
        followConceptMove(before: string, after: string): Promise<void> {
            const layout = dependencies.layout()
            const targets = layout
                ? openDocumentTargets(layout).filter((t) => conceptKey(t) === conceptKey(before) || isScopedBy(t, before))
                : []
            // The concept itself, then everything scoped by it (the cascade rule matches the
            // bracketed form, so the bare name is mapped by hand).
            const moves = [
                ...targets.filter((t) => conceptKey(t) === conceptKey(before)).map((from) => ({ from, to: after })),
                ...cascadeFor(targets, before, after),
            ]
            const conceptViews = conceptViewsOf(layout)
            for (const step of moves) {
                if (step.from === step.to) continue
                if (layout) rekeyDocument(layout, step.from, step.to)
            }
            // A pageless concept moved with its only link: no document was renamed. Extensions
            // hear of each open Draft and View it carried, then of the concept.
            const moved = (target: string) => movedConcept(target, before, after)
            reportMoves([...moves.map((step) => [step.from, step.to] as const), ...conceptViews.map((view) => [view.target, moved(view.target)] as const)], before, after)
            if (layout) moveConceptViews(layout, conceptViews, moved)
            dependencies.recents()?.rename(before, after)
            dependencies.renameInMemberLists?.([{ from: before, to: after }])
            return moveLists([{ from: before, to: after }])
        },

        /**
         * A rename that already happened - a `title` edited outside the app on a Filesystem
         * Backend (ADR 0061), or a synced document renamed on another device or by an agent. The
         * store has re-keyed the document; here everything keyed by its old name follows: the
         * open View, which reopens under the new name over the same document, recents and
         * favourites.
         */
        async followRename(from: string, to: string): Promise<void> {
            const layout = dependencies.layout()
            // Re-keyed in place, as a rename from inside the app is: the tab keeps its place
            // and is fronted only if it was the front one already. Done before the favourite
            // write is awaited, so a caller that goes on to save the layout saves the new name.
            const conceptViews = conceptViewsOf(layout)
            if (layout) rekeyDocument(layout, from, to)
            // The store reports each document it moved, scoped ones included, so only the Views
            // over this one concept follow here. Whether that rename kept the old name as an alias
            // is not known here: a Former Name gives way to a document that answers to it.
            if (from !== to) dependencies.conceptRenamed?.(from, to)
            if (from !== to) dependencies.formerNames?.()(from, to)
            if (layout) moveConceptViews(layout, conceptViews, (target) => (conceptKey(target) === conceptKey(from) ? to : undefined))
            dependencies.recents()?.rename(from, to)
            await moveLists([{ from, to }])
        },
    }
}
