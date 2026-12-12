/**
 * What an extension is never handed from a [[Protected Document]]: the two rules its menu rows are
 * registered under (`scoped-context.ts`).
 *
 * The Client's own rows read a Protected Document while it is unlocked, as its editor does. An
 * extension's rows are functions of the extension's, called with whatever the menu was raised on, so
 * the text of an unlocked Protected Document would reach them through a menu:
 *
 * - **A Context Menu target raised in a document's text** carries the line's words, the link's
 *   name or the misspelt word. An extension's row is not offered on one raised in a Protected
 *   Document, and none of the row's functions is called with it ({@link targetFromProtectedDocument}).
 * - **The Command Menu's context** names the concepts linked at the caret. In a Protected Document
 *   an extension's row is told none ({@link commandMenuContextForExtension}).
 *
 * Both rules are closed by default. A target the rule cannot place (a kind added to the Client
 * later, or one that does not name its document) counts as protected, so a new menu shows no
 * extension's rows until it is placed here, rather than showing them everywhere.
 *
 * No Svelte and no page: tested in `protected-reach.test.ts` and `protected-reach.property.test.ts`.
 */
import { BLOCK_VIEW_KIND, blockViewDocument } from '#lib/document/block-view.js'
import type { CommandMenuContext } from '#lib/surface/command-menu.js'
import type { ContextMenuTarget } from '#lib/surface/context-menu.js'

/** Whether a concept names a Protected Document, locked or not. */
export type IsProtected = (concept: string) => boolean

/** The Client's own target kinds. An extension's are under its id (`kanban.card`), which holds a dot. */
type ClientTargetKind = Exclude<ContextMenuTarget['kind'], `${string}.${string}`>

/** A target as it arrives: any object, read field by field. */
type Fields = Record<string, unknown>

/**
 * The document whose text a target holds: its concept, `null` for a target that holds no document's
 * text, or `undefined` for one that holds text and does not say whose.
 */
type TextOf = string | null | undefined

const noText = (): TextOf => null
const named = (value: unknown): TextOf => (typeof value === 'string' && value !== '' ? value : undefined)
/** The document of the editor line a link or a word stands on. */
const ofLine = (line: unknown): TextOf => (typeof line === 'object' && line !== null ? named((line as Fields).concept) : undefined)
const ofConcept = (target: Fields): TextOf => named(target.concept)

/**
 * A tab that is not a document's. A Block View titles its tab with its Block's words, so its tab is
 * that Block's document's. A tab that carries a title and not the View it shows may be one, and is
 * not placed. Any other View's title names the View, a concept or a file.
 */
function ofTab(target: Fields): TextOf {
    const view = target.view
    if (typeof view !== 'object' || view === null) return target.title === undefined ? null : undefined
    const { kind, target: shown } = view as Fields
    if (kind !== BLOCK_VIEW_KIND) return null
    return typeof shown === 'string' ? (blockViewDocument({ kind, target: shown }) ?? undefined) : undefined
}

/**
 * Whose text each kind of target holds. Every kind of the Client's is here, which the type checks:
 * a kind added to `ContextMenuTarget` fails `pnpm check` until this says where its text is from.
 */
const TEXT_OF: Record<ClientTargetKind, (target: Fields) => TextOf> = {
    // What an editor raises on a document's own text.
    line: ofConcept,
    block: ofConcept,
    'table-row': ofConcept,
    'table-column': ofConcept,
    // A link names the document it is written in or quoted from, or the line it is on.
    wikilink: (target) => named(target.document) ?? ofLine(target.line),
    misspelling: (target) => ofLine(target.line),
    // A file link in an editor names its document or its line. A file of the Library is in no document.
    asset: (target) => (target.library !== undefined ? null : (ofConcept(target) ?? ofLine(target.editorLine))),
    // What a list shows of a document: a task's words, a reference's line, its bookmarks. The index
    // lists none of a Protected Document's, and this holds whether or not it does.
    task: (target) => named(target.document),
    backlink: ofConcept,
    'bookmark-group': ofConcept,
    // A document by its name alone, which the index gives an extension too (`context.index`).
    'document-tab': noText,
    favourite: noText,
    recent: noText,
    'document-row': noText,
    // A tab that is no document's: nothing of a document, but for a Block View's.
    tab: ofTab,
    // Nothing of a document.
    bookmark: noText,
    'view-favourite': noText,
    'sidebar-view': noText,
    'activity-bar': noText,
    'plain-entry': noText,
    'plain-editor': noText,
}

/**
 * Whether a Context Menu target holds text of a Protected Document, or may: what an extension's
 * rows are never offered on. True for anything the rule cannot place.
 */
export function targetFromProtectedDocument(target: unknown, isProtected: IsProtected): boolean {
    if (typeof target !== 'object' || target === null) return true
    const kind = (target as Fields).kind
    if (typeof kind !== 'string') return true
    // A thing an extension raised a menu on holds that extension's own data.
    if (kind.includes('.')) return false
    if (!Object.hasOwn(TEXT_OF, kind)) return true
    const document = TEXT_OF[kind as ClientTargetKind](target as Fields)
    return document === undefined || (document !== null && isProtected(document))
}

const NO_CONCEPTS: readonly string[] = Object.freeze([])

/**
 * The Command Menu's context as an extension's row is told it. In a Protected Document the concepts
 * at the caret are none, since the menu reads them from the document's text. Everything else is read
 * through to the menu's own context, so a fact worked out only when a row reads it still is. A row
 * that copies the context it is given there (a spread, `Object.keys`) copies `conceptsAtCaret` alone.
 */
export function commandMenuContextForExtension(context: CommandMenuContext): CommandMenuContext {
    if (context.protectedDocument !== true) return context
    return Object.create(context, { conceptsAtCaret: { value: NO_CONCEPTS, enumerable: true } }) as CommandMenuContext
}
