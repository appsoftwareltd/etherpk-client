/**
 * Flashcards' wiring in one graph: the live model, its two Views, its Commands, Show Flashcards in
 * the Context Menus, the buttons after each marker in the editor, Make a Flashcard in the readers,
 * and the count on the Activity Bar's icon. A `.svelte.ts` module, for the runes that keep the
 * active document, the side bar's concept, the Review's scope and the count current.
 */
import type { ExtensionContext, MenuTarget } from '@appsoftwareltd/etherpk-extension-api'

import { annotationHasWords, askForFlashcard, flashcardAddedWords } from './annotation'
import { FLASHCARD_MARKER } from './cards/scan'
import { LiveFlashcardsModel } from './model/flashcards-model'
import { readScope, WHOLE_GRAPH, type ReviewAsk, type ReviewScope } from './model/scope'
import ReviewTab from './views/ReviewTab.svelte'
import Sidebar from './views/Sidebar.svelte'
import { isBulletLine, markerActions } from './views/marker-actions'
import { reactive } from './views/reactive.svelte'
import { svelteView } from './views/svelte-view.svelte'

export const SIDEBAR = 'flashcards.sidebar'
export const REVIEW = 'flashcards.review'
/** The Command that shows a concept's Flashcards in the side bar: Show Flashcards. */
export const SHOW = 'flashcards.show'
/** Where the scope last reviewed is kept on the device, so a reload returns to it. */
const SCOPE_KEY = 'review-scope'
/** Where the side bar's concept is kept on the device, so a reload returns to it. */
const FILTER_KEY = 'sidebar-concept'
/** The words a person types to delete their Review History. */
export const DELETE_WORD = 'delete'

/** Start Flashcards in the open graph; the returned function stops it. */
export function startFlashcards(context: ExtensionContext): () => void {
    const live = new LiveFlashcardsModel(context)
    // The Views and the count read the model through Svelte's reactivity.
    const model = reactive(live, live)
    const conceptScope = (name: string) => live.conceptScope(name)
    // A chosen bullet's Review is not kept: its Flashcards may be gone by the next visit, and a
    // reload must not start it again. The scope before it stays kept.
    const scope = createKept<ReviewScope>(context, SCOPE_KEY, WHOLE_GRAPH, readScope, (kept) => (kept.kind === 'chosen' ? undefined : kept))
    // The side bar's concept: the whole graph, or one concept chosen in its Name Filter.
    const filter = createKept<ReviewScope>(context, FILTER_KEY, WHOLE_GRAPH, (stored) => (typeof stored === 'string' && stored !== '' ? conceptScope(stored) : null), (kept) => (kept.kind === 'concept' ? kept.name : null))

    const openAt = (document: string, line: number, beside?: string) => {
        context.layout.openDocument(document, { line, ...(beside !== undefined && context.layout.isDesktop() ? { beside } : {}) })
    }
    // What the side bar asked the Review to go on with, until the Review tab takes it. The tab's own
    // Review does it, so a Review of the same scope keeps its Undo.
    let ask: ReviewAsk | null = null
    let asked = $state(0)
    const takeAsk = () => {
        const taken = ask
        ask = null
        return taken
    }
    const openReview = (next: ReviewScope, start: ReviewAsk | null = null) => {
        scope.set(next)
        ask = start
        if (start !== null) asked += 1
        context.layout.openView({ kind: REVIEW, target: 'review' })
        // The person asked to review, so the Review tab takes the keyboard once it draws.
        scope.askFocus()
    }
    /** Show one concept's Flashcards in the side bar, or every Flashcard's for null. */
    const showConcept = (name: string | null) => filter.set(name === null ? WHOLE_GRAPH : conceptScope(name))
    const deleteHistory = async () => {
        const answer = await context.dialogs.prompt({
            title: 'Delete your Review History',
            label: `Type "${DELETE_WORD}" to delete every answer and schedule of your Flashcards in this graph, on all your devices. The deletion cannot be undone. Your Flashcards stay in your notes.`,
            submitLabel: 'Delete',
            validate: (value) => (value.trim().toLowerCase() === DELETE_WORD ? undefined : `Type "${DELETE_WORD}" to delete, or press Cancel to keep it.`),
        })
        if (answer === undefined) return
        try {
            await model.deleteHistory()
            context.notify('Your Review History in this graph was deleted.')
        } catch (error) {
            console.error('[flashcards] could not delete the Review History', error)
            context.notify('Your Review History could not be deleted. Try again in a moment.')
        }
    }

    // The document the person is working in, for the side bar's "Filter to" link.
    let active = $state<string | null>(context.layout.activeDocument())
    const stopActive = context.events.on('document:active-changed', () => {
        active = context.layout.activeDocument()
    })
    // The side bar and the Review follow a rename of the concept they show, as the Flashcards' anchors do.
    const stopRename = context.events.on('concept:renamed', ({ from, to }) => {
        const fromKey = context.concepts.key(from)
        for (const kept of [scope, filter]) {
            const current = kept.current
            if (current.kind === 'concept' && current.key === fromKey) kept.set(conceptScope(to))
        }
    })

    context.views.register(
        SIDEBAR,
        svelteView(Sidebar, { model, activeDocument: () => active, filter: () => filter.current, showConcept, nameFilters: context.nameFilters, openReview, openAt: (document: string, line: number) => openAt(document, line), deleteHistory }),
    )
    context.views.register(REVIEW, svelteView(ReviewTab, { model, scope: () => scope.current, focusAsked: () => scope.focusAsked, asked: () => asked, takeAsk, quotes: context.quotes, openAt }))
    context.commands.register('flashcards.reveal', () => context.layout.reveal(SIDEBAR))
    context.keybindings.register({ key: 'Alt+Q', command: 'flashcards.reveal', label: 'Flashcards', group: 'Sidebars' })
    context.commands.register('flashcards.review', () => openReview(WHOLE_GRAPH))

    // Show Flashcards on a document's tab or a link: the side bar, with its Name Filter on that concept.
    context.commands.register(SHOW, (arg) => {
        const target = arg as MenuTarget | undefined
        if (!conceptTarget(target)) return
        showConcept(target.concept)
        context.layout.reveal(SIDEBAR)
    })
    context.contextMenu.register({
        id: SHOW,
        label: 'Show Flashcards',
        command: SHOW,
        // The side bar's own icon, the one on the Activity Bar.
        icon: 'flashcards',
        // Last of the rows that show something about the concept: after Show Tasks (9).
        order: 9.5,
        when: conceptTarget,
    })

    // After each marker in the editor: Review (or Preview) the bullet's Flashcards, or add the answer
    // an Unfinished Flashcard needs.
    context.editor.registerLinkActions({
        concept: FLASHCARD_MARKER,
        actions: (target) =>
            markerActions(
                live.flashcardsAt(target.document, target.line, target.text),
                {
                    // Each press a Review of its own: pressed again, the same bullet starts again.
                    review: (ids, words) => openReview({ kind: 'chosen', ids, name: words, asked: Date.now() }),
                    // Offered on a bullet only, and the Client says why when it adds nothing there.
                    addAnswer: (editor) => void editor.addChildBullet(),
                },
                Date.now(),
                isBulletLine(target.text),
            ),
        // Only what changes a button, never the clock alone: every open editor draws them again on each call.
        subscribe: (listener) => live.subscribeMarkers(listener),
    })

    // Make a Flashcard from a PDF annotation or an EBook highlight: it asks for the answer first,
    // then writes the quote, its link and the marker to today's journal, with the answer under it.
    context.annotations.registerAction({
        id: 'flashcards.from-annotation',
        title: 'Make a Flashcard',
        icon: 'flashcards',
        appliesTo: annotationHasWords,
        lines: (annotation) => askForFlashcard(annotation, (options) => context.dialogs.prompt(options)),
        done: flashcardAddedWords,
    })

    // The count on the Activity Bar's icon: how many Flashcards wait now in the whole graph.
    const stopBadge = $effect.root(() => {
        $effect(() => {
            if (model.status !== 'ready') return
            const waiting = model.waiting
            context.views.setBadge(SIDEBAR, waiting, `${waiting} to review`)
        })
    })

    void live.start()
    return () => {
        stopBadge()
        stopActive()
        stopRename()
        live.stop()
    }
}

/** A target with a concept: a document's tab, or a link. */
function conceptTarget(target: MenuTarget | undefined): target is MenuTarget & { kind: 'document-tab' | 'wikilink'; concept: string } {
    return (target?.kind === 'document-tab' || target?.kind === 'wikilink') && typeof (target as { concept?: unknown }).concept === 'string'
}

/**
 * A scope kept on the device for a reload: the Review's, or the side bar's concept. `read` turns a
 * stored value back into a scope (null when it is not one) and `write` turns one into what is stored.
 */
function createKept<T extends ReviewScope>(context: ExtensionContext, key: string, initial: T, read: (stored: unknown) => T | null, write: (scope: T) => unknown = (scope) => scope) {
    // `write` answers undefined for a scope that is not kept: what was kept before it stays.
    // Raw: a scope is replaced whole, never changed in place, and setting the same scope again must
    // not count as a change, or the Review tab would start a new Review and lose its Undo.
    let current = $state.raw<T>(initial)
    /** Counts the times the person asked to review, so the tab can take the keyboard each time. */
    let focusAsked = $state(0)
    /** Set before the stored value came back: the person's choice wins over the device's memory. */
    let chosen = false
    void context.records
        .get<unknown>(key)
        .then((stored) => {
            const kept = read(stored)
            if (kept && !chosen) current = kept
        })
        .catch((error) => console.warn(`[flashcards] could not read ${key}, so it starts as it would on a new device`, error))
    return {
        get current() {
            return current
        },
        get focusAsked() {
            return focusAsked
        },
        askFocus() {
            focusAsked += 1
        },
        set(next: T) {
            chosen = true
            if (JSON.stringify(next) === JSON.stringify(current)) return
            current = next
            const stored = write(next)
            if (stored === undefined) return
            void context.records.set(key, stored).catch((error) => console.warn(`[flashcards] could not keep ${key}`, error))
        },
    }
}
