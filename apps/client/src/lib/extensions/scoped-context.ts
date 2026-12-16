/**
 * One extension's context for one open graph (ADR 0121): the published {@link ExtensionContext},
 * built over the workspace's own registries, and scoped to the extension.
 *
 * Scoped means three things:
 *
 * - **Names.** A Command, a Context Menu row, a Command Menu row and a Graph Sidebar button must
 *   sit under the extension's id, so two extensions can never take each other's names. An icon the manifest
 *   gives is registered under the id too, and a row that names it is pointed at that.
 * - **Clean-up.** Everything added through the context is remembered and taken back by
 *   `dispose`, which the host calls when the graph closes or the extension is switched off. An
 *   extension never has to undo its own registrations, and one that forgets cannot leave a dead
 *   Command behind.
 * - **Reach.** Only the Events the API names can be heard, and nothing here leads to a document
 *   store, a key or a sync engine. An extension that does not come with EtherPK (one from the
 *   Extension Directory, or one side-loaded while it is written) reaches only the API's Stable part
 *   (`stableOnly`, ADR 0120, amended 2026-10-17): every part but `contributions`. It runs its own
 *   Commands, the other extensions' and the Client's that `CLIENT_COMMANDS` names, and no other.
 * - **Chords.** A key chord the Client or another extension binds already stays theirs: the
 *   extension's binding is skipped with a warning rather than stopping the extension starting.
 *
 * After `dispose` the context adds nothing: a callback that fires late does no harm.
 */
import type {
    CommandBarButton,
    CommandMenuContext,
    CommandMenuItem,
    ContextMenuItem,
    ExtensionContext,
    ExtensionContributions,
    ExtensionEventName,
    ExtensionEventPayloads,
    GraphSidebarButton,
    IconMarkup,
    InlinePanel,
    MenuTarget,
    ViewContribution,
} from '@appsoftwareltd/etherpk-extension-api'
import { CLIENT_COMMANDS, type Fact, type Facts, declaredCondition, declaredText } from '@appsoftwareltd/etherpk-extension-api'

import { PLAYER_FRAME_HOSTS } from '@appsoftwareltd/etherpk-shared/frame-hosts'

import { INTERACTIVE_FENCE_KIND } from '#lib/document/view/augmentations/interactive-fence-contract.js'
import { extensionSettingKey } from '#lib/person-settings/person-settings.js'
import { registerCommandBarItem } from '#lib/surface/command-bar.js'
import { registerCommandMenuItem, type CommandMenuItem as ClientCommandMenuItem } from '#lib/surface/command-menu.js'
import { registerContextMenuItem, type ContextMenuItem as ClientContextMenuItem } from '#lib/surface/context-menu.js'
import { registerGraphSidebarButton } from '#lib/surface/graph-sidebar-buttons.js'
import { registerJournalPanel } from '#lib/surface/journal-panels.js'
import { annotationActionText, registerAnnotationAction } from '#lib/surface/annotation-actions.js'
import type { BlockPlace } from '#lib/document/journal-placement.js'
import { registerLinkActions } from '#lib/surface/link-actions.js'
import { setViewBadge } from '#lib/surface/view-badges.svelte.js'
import type { EventName } from '#lib/surface/index.js'

import { type CatalogueEntry, comesWithEtherpk } from './catalogue'
import { toInteractiveFence } from './fence-widgets'
import { buildFrame } from './frames'
import { commandMenuContextForExtension, targetFromProtectedDocument } from './protected-reach'
import { type ContextLifecycle, extensionPersonStorage, extensionSettings } from './person-scoped'
import type { ClientServices, GraphServices } from './services'

/** An extension's id or a name under it, as a fence's info word may take them. */
const FENCE_NAME = /^[a-z][a-z0-9-]*$/

export { RECORD_LIMIT } from './person-scoped'


/**
 * The stylesheets a loaded extension's Views, fence widgets and Journal Panels adopt in their shadow
 * roots, or null where they have none: compiled in, in the page, or in frames.
 */
export function shadowStylesOf(entry: CatalogueEntry): { styles: string[] } | null {
    if (entry.source !== 'loaded') return null
    const { isolation, styles } = entry.package.manifest
    if (isolation === 'page' || isolation === 'frames') return null
    return { styles: (styles ?? []).map((path) => `${entry.base}${path.replace(/^\.\//, '')}`) }
}

/** The Events an extension may hear: the API's catalogue, and no other of the Client's. */
export const EXTENSION_EVENTS: readonly ExtensionEventName[] = ['document:active-changed', 'concept:renamed', 'document:deleted', 'documents:changed', 'theme:changed']

export interface ScopedContext {
    context: ExtensionContext
    /** Take back everything the extension added. Idempotent. */
    dispose(): void
}

const noop = () => {}

export function createScopedContext(
    entry: CatalogueEntry,
    graph: GraphServices,
    client: ClientServices,
    supplyView: (kind: string, view: ViewContribution) => () => void,
    /** The ids of every extension in the catalogue, whose Commands another extension may run. */
    extensionIds: () => readonly string[] = () => [],
): ScopedContext {
    const id = entry.id
    const manifest = entry.package.manifest
    const bundled = comesWithEtherpk(entry)
    const declaredKinds = new Set((manifest.views ?? []).map((view) => view.kind))
    /** The View kinds the extension has shown a count on, each taken back when it stops. */
    const badged = new Set<string>()
    /** The Blocks `editor.blockAtCaret` read for this extension, and where each is: all `replaceBlock` will write over. */
    const readBlocks = new WeakMap<object, BlockPlace>()
    /**
     * An extension that comes with EtherPK, which may use the Proposed part and run any Command: one
     * compiled in, or a loaded one the Client names, or a dev folder standing in for one of those.
     */
    const builtIn = entry.source === 'compiled-in' || (entry.builtIn === true && !entry.installed)
    /** An extension in frames that does not come with EtherPK: held to what its install showed. */
    const inFrames = !builtIn && manifest.isolation === 'frames'
    const storagePrefix = storagePrefixOf(entry)
    /**
     * Whether the extension may run a Command (ADR 0120, amended 2026-10-17): its own, another
     * extension's, or one of the Client's Stable Commands. One that comes with EtherPK may run any.
     */
    /** The Commands this extension registered. */
    const registered = new Set<string>()
    /**
     * A Command under the extension's id, unless something else registered it: the Client's own
     * Commands begin with words an extension's id could be, such as `git` or `publish`.
     */
    const isOwn = (command: string) => command.startsWith(`${id}.`) && (registered.has(command) || !graph.commands.has(command))
    const mayRun = (command: string) => {
        if (builtIn || isOwn(command) || CLIENT_COMMANDS.includes(command)) return true
        // An extension in frames runs no other extension's Command, which would act with that
        // extension's reach, beyond what install showed for this one (ADR 0236).
        if (inFrames) return false
        const dot = command.indexOf('.')
        return dot > 0 && extensionIds().includes(command.slice(0, dot))
    }
    const runs = (what: string, command: string) => {
        if (mayRun(command)) return
        if (inFrames) throw new Error(`${what} runs "${command}", which is not one of its own Commands. An extension in frames runs only its own Commands and those CLIENT_COMMANDS names.`)
        throw new Error(`${what} runs "${command}", a Command of the Client that extensions may not run. Run one of the extension's own, another extension's, or one CLIENT_COMMANDS names.`)
    }
    const ownIcons = new Set(Object.keys(manifest.icons ?? {}))
    const disposers: (() => void)[] = []
    let disposed = false
    /** How many link action registrations the extension has made, which names each one. */
    let linkActionRegistrations = 0

    /** Keep a registration's undo, or undo it at once when the context is already disposed. */
    const keep = (undo: () => void): (() => void) => {
        if (disposed) {
            undo()
            return noop
        }
        let done = false
        const once = () => {
            if (done) return
            done = true
            undo()
        }
        disposers.push(once)
        return once
    }
    const own = (what: string, name: string) => {
        if (!name.startsWith(`${id}.`)) throw new Error(`${what} "${name}" must start with "${id}."`)
    }
    // A loaded extension's fence widgets and Journal Panels mount like its Views: in a shadow root
    // holding its stylesheets, unless it mounts in the page (ADR 0121, amended 2026-10-10) or runs
    // in frames, where each is drawn in a frame of its own (ADR 0236).
    const fenceIsolation = shadowStylesOf(entry)
    /**
     * The facts the extension set (`conditions.set`), which its declared conditions and words are
     * answered from, beside what the Client knows of the thing a menu was raised on (ADR 0236).
     */
    const ownFacts: Record<string, Fact> = {}
    /** A row's condition as the Client asks it: the extension's function, or its declared text read once. */
    const conditionOf = <T>(when: string | ((given: T) => boolean) | undefined, factsOf: (given: T) => Facts): ((given: T) => boolean) | undefined => {
        if (typeof when !== 'string') return when
        const declared = declaredCondition(when)
        return (given) => declared({ ...ownFacts, ...factsOf(given) })
    }
    /** A row's words: the extension's function, or text with facts in braces, read once. */
    const wordsOf = <T, R extends string | undefined>(words: string | ((given: T) => R) | undefined, factsOf: (given: T) => Facts): string | ((given: T) => R | string) | undefined => {
        if (typeof words !== 'string' || !words.includes('{')) return words
        const declared = declaredText(words)
        return (given) => declared({ ...ownFacts, ...factsOf(given) })
    }
    /** What the Client knows of a Context Menu's target, as facts. Never asked of a target in a Protected Document's text. */
    const targetFacts = (target: MenuTarget): Facts => {
        const fields = target as { kind: string; concept?: unknown; vertical?: unknown }
        return { kind: fields.kind, concept: typeof fields.concept === 'string' ? fields.concept : undefined, vertical: fields.vertical === true, task: graph.menuTask(target) !== null, desktop: graph.layout.isDesktop() }
    }
    /** What the Client knows of the Command Menu's place, as facts, with no concept of a Protected Document's. */
    const menuFacts = (menu: CommandMenuContext): Facts => ({
        inTable: menu.inTable,
        tableInsertable: menu.tableInsertable,
        bodyWritable: menu.bodyWritable,
        protectedDocument: menu.protectedDocument === true,
        blockAtCaret: menu.blockAtCaret,
        conceptAtCaret: menu.conceptsAtCaret?.[0],
        conceptsAtCaret: menu.conceptsAtCaret?.length ?? 0,
        desktop: graph.layout.isDesktop(),
    })
    /** What the extension's parts share while the graph is open (`context.shared`): in the page, one part's own. */
    const sharedValues = new Map<string, unknown>()
    const sharedListeners = new Set<() => void>()
    /** The extension's own icon by its registered name, or the Client's icon of that name. */
    const icon = (name: string | undefined) => (name !== undefined && ownIcons.has(name) ? `${id}.${name}` : name)

    // The (kind, id) pairs this extension added, so `unregister` can tell its own from others'.
    // Neither a kind nor an id may contain `:` (contribution-registry.ts), so it separates them.
    const added = new Set<string>()
    const contributions: ExtensionContributions = {
        register(kind, contributionId, value) {
            if (disposed) return noop
            const undo = graph.contributions.register(kind, contributionId, value)
            const pair = `${kind}:${contributionId}`
            added.add(pair)
            return keep(() => {
                added.delete(pair)
                undo()
            })
        },
        unregister(kind, contributionId) {
            // Only the extension's own: one it never added stays where it is.
            const pair = `${kind}:${contributionId}`
            if (!added.delete(pair)) return
            graph.contributions.unregister(kind, contributionId)
        },
        get: (kind, contributionId) => graph.contributions.get(kind, contributionId),
        has: (kind, contributionId) => graph.contributions.has(kind, contributionId),
        list: (kind) => graph.contributions.list(kind),
    }

    const life: ContextLifecycle = { keep, disposed: () => disposed }

    /**
     * Hear when one of the extension's own settings changes, and not another's: what its fences'
     * quotes answer may follow them, so a kept quote is asked for again (ADR 0146).
     */
    const settingsPrefix = extensionSettingKey(id, '')
    const settingsNow = () => JSON.stringify(client.settings.keys(settingsPrefix).map((key) => [key, client.settings.get(key)]))
    const ownSettingsChanged = (listener: () => void): (() => void) => {
        if (disposed) return noop
        let last = settingsNow()
        return keep(
            client.settings.subscribe(() => {
                const now = settingsNow()
                if (now === last) return
                last = now
                listener()
            }),
        )
    }

    const context: ExtensionContext = {
        extensionId: id,
        graphId: graph.graphId,
        clientVersion: client.clientVersion,
        dev: client.dev,
        // An extension in the page is one part. In frames the Frame Runtime answers this (ADR 0236).
        part: 'extension',
        views: {
            register(kind, view) {
                if (!declaredKinds.has(kind)) throw new Error(`View kind "${kind}" is not declared in the manifest.`)
                return disposed ? noop : keep(supplyView(kind, view))
            },
            setBadge(kind, count, label) {
                if (!declaredKinds.has(kind)) throw new Error(`View kind "${kind}" is not declared in the manifest.`)
                if (disposed) return
                // The first count a kind shows is taken back with the extension's other registrations.
                if (!badged.has(kind)) {
                    badged.add(kind)
                    keep(() => setViewBadge(kind, null))
                }
                setViewBadge(kind, count, label)
            },
        },
        commands: {
            register(commandId, handler) {
                own('Command', commandId)
                if (disposed) return noop
                const undo = graph.commands.register(commandId, handler)
                registered.add(commandId)
                return keep(() => {
                    registered.delete(commandId)
                    undo()
                })
            },
            execute: (commandId, arg) => {
                try {
                    runs('The extension', commandId)
                } catch (error) {
                    return Promise.reject(error)
                }
                return graph.commands.execute(commandId, arg)
            },
            has: (commandId) => mayRun(commandId) && graph.commands.has(commandId),
        },
        contextMenu: {
            register(item: ContextMenuItem) {
                own('Context Menu row', item.id)
                runs(`Context Menu row "${item.id}"`, item.command)
                if (disposed) return noop
                // Never a target raised in a Protected Document's text: the row is not offered on one,
                // and none of its functions is called with it (`protected-reach.ts`).
                const kept = (target: unknown) => targetFromProtectedDocument(target, (concept) => graph.isProtected(concept))
                // A condition or words declared as text are read here, once, and answered from facts
                // when the menu opens (ADR 0236). Text that cannot be read throws now.
                const when = conditionOf(item.when, targetFacts)
                const label = wordsOf(item.label, targetFacts)
                const separatorBefore = typeof item.separatorBefore === 'string' ? conditionOf(item.separatorBefore, targetFacts) : item.separatorBefore
                const row = {
                    ...item,
                    icon: icon(item.icon),
                    when: (target: MenuTarget) => !kept(target) && (when?.(target) ?? true),
                    label: typeof label === 'function' ? (target: MenuTarget) => (kept(target) ? '' : label(target)) : label,
                    separatorBefore: typeof separatorBefore === 'function' ? (target: MenuTarget) => !kept(target) && separatorBefore(target) : separatorBefore,
                } as unknown as ClientContextMenuItem
                return keep(registerContextMenuItem(graph.contributions, row))
            },
            taskOf: (target) => graph.menuTask(target),
        },
        commandMenu: {
            register(item: CommandMenuItem) {
                own('Command Menu row', item.id)
                runs(`Command Menu row "${item.id}"`, item.command)
                if (disposed) return noop
                // In a Protected Document the row is told no concept at the caret, which the menu reads
                // from the document's text (`protected-reach.ts`).
                const when = conditionOf(item.when, menuFacts)
                const detail = wordsOf(item.detail, menuFacts)
                const row = {
                    ...item,
                    icon: icon(item.icon),
                    ...(when ? { when: (menu: CommandMenuContext) => when(commandMenuContextForExtension(menu)) } : {}),
                    ...(typeof detail === 'function' ? { detail: (menu: CommandMenuContext) => detail(commandMenuContextForExtension(menu)) } : {}),
                } as ClientCommandMenuItem
                return keep(registerCommandMenuItem(graph.contributions, row))
            },
        },
        commandBar: {
            register(button: CommandBarButton) {
                own('Command Bar button', button.id)
                runs(`Command Bar button "${button.id}"`, button.command)
                if (disposed) return noop
                // Pinned, in the group at the bar's right end; otherwise after every editing button.
                return keep(
                    registerCommandBarItem(graph.contributions, {
                        id: button.id,
                        icon: icon(button.icon) ?? 'default',
                        label: button.title,
                        command: button.command,
                        args: button.args,
                        align: button.pinned ? 'end' : 'start',
                        order: EXTENSION_COMMAND_BAR_ORDER,
                        files: button.files,
                    }),
                )
            },
        },
        graphSidebar: {
            register(button: GraphSidebarButton) {
                own('Activity Bar shortcut', button.id)
                runs(`Activity Bar shortcut "${button.id}"`, button.command)
                if (disposed) return noop
                const { when: asked, ...rest } = button
                const when = conditionOf<undefined>(asked, () => ({}))
                return keep(registerGraphSidebarButton(graph.contributions, { ...rest, ...(when ? { when: () => when(undefined) } : {}), icon: icon(button.icon), bundled }))
            },
        },
        journalPanels: {
            register(panel) {
                own('Journal Panel', panel.id)
                if (disposed) return noop
                return keep(
                    registerJournalPanel(graph.contributions, {
                        id: panel.id,
                        extensionName: manifest.displayName,
                        isolation: fenceIsolation,
                        mount: (element, props) => panel.mount(element, props),
                    }),
                )
            },
        },
        // Blocks written to today's journal, under a concept or at the end (Proposed), in the shape an
        // annotation action answers and checked the same way (`annotationActionText`).
        journal: {
            async add(options) {
                if (disposed) throw new Error(`${manifest.displayName} was switched off before it could write to today's journal.`)
                const text = annotationActionText({ id: `${id}.journal` }, options?.blocks)
                if (text === null) throw new Error('context.journal.add needs at least one block.')
                const concept = options.concept
                if (concept !== null && concept !== undefined && (typeof concept !== 'string' || concept.trim() === '')) throw new Error('context.journal.add was given a concept that is not a name.')
                return { day: await graph.journal.add(text, typeof concept === 'string' ? concept.trim() : null) }
            },
        },
        // Buttons beside Copy to journal in the PDF and EBook readers (Proposed): the readers draw and
        // run them (`surface/annotation-actions.ts`), and an icon of the extension's own is drawn by
        // the name it is registered under.
        annotations: {
            registerAction(action) {
                own('Annotation action', action.id)
                if (disposed) return noop
                return keep(
                    registerAnnotationAction(graph.contributions, {
                        id: action.id,
                        title: action.title,
                        icon: icon(action.icon) ?? 'default',
                        extensionName: manifest.displayName,
                        forPage: action.forPage === true,
                        appliesTo: (annotation) => action.appliesTo?.(annotation) ?? true,
                        lines: (annotation) => action.lines(annotation),
                        done: (annotation, lines) => (typeof action.done === 'function' ? action.done(annotation, lines) : action.done),
                    }),
                )
            },
        },
        // Values the extension's parts share (ADR 0236). In the page an extension is one part, so
        // these are its own, heard by its own listeners, and gone when it stops.
        shared: {
            get: <T>(key: string) => sharedValues.get(key) as T | undefined,
            set(key, value) {
                if (disposed) return
                if (value === null || value === undefined) sharedValues.delete(key)
                else sharedValues.set(key, value)
                for (const listener of [...sharedListeners]) listener()
            },
            subscribe(listener) {
                if (disposed) return noop
                sharedListeners.add(listener)
                return keep(() => sharedListeners.delete(listener))
            },
        },
        // Facts the extension's declared conditions and words read (ADR 0236), under its own id.
        conditions: {
            set(name, value) {
                own('A fact', name)
                if (disposed) return
                if (value === null || value === undefined) delete ownFacts[name]
                else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') ownFacts[name] = value
                else throw new Error(`The fact "${name}" must be text, a number, true or false.`)
            },
        },
        keybindings: {
            register(binding) {
                own(`The chord ${binding.key}'s Command`, binding.command)
                if (disposed) return noop
                try {
                    return keep(graph.keybindings.add(binding))
                } catch (error) {
                    // Bound already, by the Client or another extension: theirs it stays, so a chord the
                    // Client adds in a later release never stops an extension from starting.
                    console.warn(`[extensions] ${id}: ${binding.key} is not bound to ${binding.command}`, error)
                    return noop
                }
            },
        },
        contributions,
        events: {
            on<K extends ExtensionEventName>(name: K, listener: (payload: ExtensionEventPayloads[K]) => void) {
                if (!EXTENSION_EVENTS.includes(name)) throw new Error(`Extensions cannot listen to "${name}".`)
                if (disposed) return noop
                return keep(graph.events.on(name as EventName, listener as never))
            },
        },
        index: {
            allConcepts: () => graph.index.allConcepts(),
            linkGraph: () => graph.index.linkGraph(),
            onUpdated: (listener) => (disposed ? noop : keep(graph.index.onUpdated(listener))),
        },
        documents: graph.documents,
        records: graph.records(id),
        personalRecords: graph.personalRecords(id),
        quotes: graph.quotes,
        nameFilters: graph.nameFilters,
        // The document editor in the extension's element (Proposed): taken back as the extension
        // stops, so an editor it forgot holds no document open.
        embeddedEditors: {
            mount(element, options) {
                // A task's part is the document's own lines, so never a Protected Document's: the
                // editor would draw them in the extension's element and `text()` would answer them.
                // A draft is the extension's own text.
                const source = options?.source
                const document = source?.kind === 'task' && typeof source.document === 'string' ? source.document : null
                const isProtected = () => document !== null && graph.isProtected(document)
                if (isProtected()) throw new Error('An embedded editor cannot show a task of a Protected Document.')
                const mounted = graph.embeddedEditors.mount(element, options)
                const destroy = keep(() => mounted.destroy())
                return {
                    set: (changes) => mounted.set(changes),
                    focus: () => mounted.focus(),
                    // Asked again at each read: the person may protect the document while the editor is drawn.
                    text: () => (isProtected() ? '' : mounted.text()),
                    shownLine: () => (isProtected() ? null : mounted.shownLine()),
                    addFile: () => mounted.addFile(),
                    destroy,
                }
            },
        },
        assets: graph.assets,
        layout: {
            ...graph.layout,
            // Only the extension's own Sidebar residents: another's is theirs to bring forward.
            reveal: (kind) => {
                if (declaredKinds.has(kind)) graph.layout.reveal(kind)
            },
            // Only the extension's own Views: another's tab is theirs, and the person's, to close.
            closeView: (view) => {
                if (declaredKinds.has(view.kind)) graph.layout.closeView(view)
            },
            // A window the extension opened closes with its context, as its other registrations go.
            openWindow(options) {
                if (disposed) return { close: noop }
                const opened = graph.layout.openWindow(options)
                const undo = keep(() => opened.close())
                return {
                    close() {
                        undo()
                    },
                }
            },
        },
        concepts: graph.concepts,
        storage: {
            get<T>(key: string): T | undefined {
                try {
                    const raw = client.storage?.getItem(storagePrefix + key)
                    return raw === null || raw === undefined ? undefined : (JSON.parse(raw) as T)
                } catch {
                    return undefined
                }
            },
            set(key, value) {
                try {
                    client.storage?.setItem(storagePrefix + key, JSON.stringify(value))
                } catch {
                    // A browser refusing storage keeps nothing, which the API allows.
                }
            },
            remove(key) {
                try {
                    client.storage?.removeItem(storagePrefix + key)
                } catch {
                    // As above.
                }
            },
        },
        settings: extensionSettings(id, manifest, client, life),
        personStorage: extensionPersonStorage(id, client, life),
        auth: {
            redirectUri: client.signIn.redirectUri,
            authorize(url, options) {
                if (disposed) return Promise.reject(new Error(`${manifest.displayName} was stopped.`))
                return client.signIn.authorize(url, options)
            },
        },
        theme: { isDark: () => client.isDark() },
        // The Client's trusted markup is the API's `IconMarkup`: both are opaque, so it reaches the
        // extension's `{@html}` still trusted and is not sanitized a second time.
        icons: { svg: (name, options) => client.iconSvg(icon(name) ?? name, options) as unknown as IconMarkup },
        notify: (text, options) => graph.notify(text, options),
        editor: {
            registerFence(info, widget, options = {}) {
                // The extension's id, an ordinary fence, or a name under it, an Extension Fence
                // (ADR 0138): never another extension's word, and never one of the Client's own.
                const dot = info.indexOf('.')
                const owned = dot === -1 ? info === id : info.slice(0, dot) === id && FENCE_NAME.test(info.slice(dot + 1))
                if (!owned) throw new Error(`A fence's info word must be "${id}" or "${id}.<name>", not "${info}".`)
                if (disposed) return noop
                // The editor frame is Proposed: only the extensions that come with EtherPK draw in it.
                if ((options.frame !== undefined || options.asImage !== undefined) && !builtIn) throw new Error("A fence's frame is in the Proposed part of the Extension API, which only the extensions that come with EtherPK may use.")
                const fence = toInteractiveFence(manifest.displayName, widget, options, fenceIsolation, { settingsChanged: ownSettingsChanged, notify: (text, notice) => graph.notify(text, notice) })
                return keep(graph.contributions.register(INTERACTIVE_FENCE_KIND, info, fence))
            },
            insertBlock: (text, options) => (disposed ? false : graph.editor.insertBlock(text, options)),
            // The Block at the caret (Proposed): its words and nested Blocks, never a Protected
            // Document's, and where it was kept by the Client, so `replaceBlock` writes only a Block
            // this extension read.
            blockAtCaret() {
                const place = disposed ? null : graph.editor.blockAtCaret()
                if (!place) return null
                const snapshot = Object.freeze({ document: place.document, words: place.block.words, nested: place.block.nested })
                readBlocks.set(snapshot, place)
                return snapshot
            },
            async replaceBlock(block, blocks) {
                const place = readBlocks.get(block)
                if (!place) throw new Error('context.editor.replaceBlock was given a Block that context.editor.blockAtCaret did not read.')
                if (disposed) throw new Error(`${manifest.displayName} was switched off before it could write the Block.`)
                const text = annotationActionText({ id: `${id}.replaceBlock` }, blocks)
                if (text === null) throw new Error('context.editor.replaceBlock needs at least one block.')
                const written = await graph.editor.replaceBlock(place, text.replace(/\n+$/, '').split('\n'))
                return { where: written.where, document: written.document }
            },
            openPanel(options) {
                if (disposed) return null
                const panel = graph.editor.openPanel(options)
                // A panel the extension opened closes with its context.
                if (panel) keep(() => panel.close())
                return panel
            },
            // Buttons after links to a concept (Proposed): the editor draws and runs them
            // (`augmentations/link-actions.ts`). A button not under the extension's id is refused
            // where it is answered, which the editor reports to the console and draws nothing for.
            registerLinkActions(actions) {
                if (disposed) return noop
                linkActionRegistrations += 1
                return keep(
                    registerLinkActions(graph.contributions, `${id}.link-actions-${linkActionRegistrations}`, {
                        concept: actions.concept,
                        // Offered on the menu of the link's whole line too (Proposed).
                        ...(actions.forLine === true ? { forLine: true } : {}),
                        extensionName: manifest.displayName,
                        actions(target) {
                            return actions.actions(target).map((action) => {
                                own('Link action', action.id)
                                return { id: action.id, icon: icon(action.icon) ?? 'default', label: action.label, run: (at, editor) => action.run(at, editor), ...(action.menuOnly === true ? { menuOnly: true } : {}) }
                            })
                        },
                        // An extension whose `subscribe` throws is heard no more than one with none:
                        // its fault must not reach the editor that asked, whose other buttons still draw.
                        subscribe: (listener) => {
                            try {
                                return actions.subscribe?.(listener) ?? noop
                            } catch (error) {
                                console.error(`[extensions] ${manifest.displayName}: its link actions could not be asked to say when they change`, error)
                                return noop
                            }
                        },
                    }),
                )
            },
        },
        // The dialog names the extension, so a person knows who is asking.
        dialogs: {
            prompt: (options) => client.dialogs.prompt(options, manifest.displayName),
            choose: (options) => client.dialogs.choose(options, manifest.displayName),
            // Drawn beside the extension's own element, so it needs no name to say whose it is.
            pickDate: (options) => client.dialogs.pickDate(options),
            // Several fields at once (Proposed), drawn and named as the prompt is.
            form: (options) => client.dialogs.form(options, manifest.displayName),
            editBlock: (options) => client.dialogs.editBlock(options, manifest.displayName),
            // A frame around the extension's own elements (Proposed), which names nobody: the extension
            // draws everything in it. Taken away as the extension stops, as a window it opened is.
            frame(options) {
                const framed = client.dialogs.frame(options)
                const destroy = keep(() => framed.destroy())
                return { set: (changes) => framed.set(changes), destroy }
            },
        },
        embeds: {
            frameHosts: PLAYER_FRAME_HOSTS,
            frame: (options) => buildFrame(options),
        },
    }

    return {
        context: builtIn ? context : stableOnly(context),
        dispose() {
            if (disposed) return
            disposed = true
            for (const undo of disposers.reverse()) {
                try {
                    undo()
                } catch (error) {
                    console.error(`[extensions] ${id}: taking back a registration failed`, error)
                }
            }
            disposers.length = 0
        },
    }
}

/** A Proposed member, for an extension that may not use it: any call throws, saying why. */
function refuse(member: string): () => never {
    return () => {
        throw new Error(`context.${member} is in the Proposed part of the Extension API, which only the extensions that come with EtherPK may use.`)
    }
}

/**
 * An inline panel as an extension that may not use the Proposed part holds it: every Stable member,
 * and `lineText` (Proposed since 2026-10-20) refusing. The same wrapper for the panel `openPanel`
 * returns and the one its `mount` is given, so the extension can tell its panel by identity.
 */
function stablePanel(panel: InlinePanel, wrapped: WeakMap<InlinePanel, InlinePanel>): InlinePanel {
    const known = wrapped.get(panel)
    if (known) return known
    const stable: InlinePanel = {
        get document() {
            return panel.document
        },
        get isOpen() {
            return panel.isOpen
        },
        insertBlock: (text) => panel.insertBlock(text),
        focus: () => panel.focus(),
        resize: (height) => panel.resize(height),
        outline: () => panel.outline(),
        lineText: refuse('editor.openPanel().lineText'),
        close: () => panel.close(),
    }
    wrapped.set(panel, stable)
    return stable
}

/**
 * The context an extension that does not come with EtherPK gets: every Stable part, with the
 * Proposed members, `contributions` and an inline panel's `lineText`, refusing (ADR 0120, amended
 * 2026-10-17). It reaches the
 * Client's own registries, where an extension could take any kind's entries, another extension's
 * fence word among them, and its kinds and values are the Client's internals, which change between
 * releases. Each part that a registry serves through `contributions` is reached through a checked
 * part instead, such as `editor.registerFence`.
 */
function stableOnly(context: ExtensionContext): ExtensionContext {
    const panels = new WeakMap<InlinePanel, InlinePanel>()
    return {
        ...context,
        editor: {
            ...context.editor,
            openPanel(options) {
                const panel = context.editor.openPanel({ ...options, mount: (host, opened) => options.mount(host, stablePanel(opened, panels)) })
                return panel ? stablePanel(panel, panels) : null
            },
            registerLinkActions: refuse('editor.registerLinkActions'),
            blockAtCaret: refuse('editor.blockAtCaret'),
            replaceBlock: refuse('editor.replaceBlock'),
        },
        views: { ...context.views, setBadge: refuse('views.setBadge') },
        layout: { ...context.layout, closeView: refuse('layout.closeView'), isDraft: refuse('layout.isDraft') },
        personalRecords: {
            problem: refuse('personalRecords.problem'),
            open: refuse('personalRecords.open'),
            names: refuse('personalRecords.names'),
            delete: refuse('personalRecords.delete'),
        },
        quotes: { mount: refuse('quotes.mount') },
        nameFilters: { mount: refuse('nameFilters.mount') },
        embeddedEditors: { mount: refuse('embeddedEditors.mount') },
        annotations: { registerAction: refuse('annotations.registerAction') },
        journal: { add: refuse('journal.add') },
        dialogs: { ...context.dialogs, form: refuse('dialogs.form'), editBlock: refuse('dialogs.editBlock'), frame: refuse('dialogs.frame') },
        contributions: {
            register: refuse('contributions.register'),
            unregister: refuse('contributions.unregister'),
            get: refuse('contributions.get'),
            has: refuse('contributions.has'),
            list: refuse('contributions.list'),
        },
    }
}

/** An extension's Command Bar buttons sort after the Client's own (the last, zoom in, is 110). */
const EXTENSION_COMMAND_BAR_ORDER = 1000

/**
 * What an extension's stored values are kept under. A release from the Extension Directory keeps them
 * under `etherpk-extension-data:<id>:`, which no part of the Client uses, so no id can name the
 * Client's own keys. One that comes with EtherPK, or a dev folder, keeps the older form `etherpk-<id>:`.
 */
export function storagePrefixOf(entry: Pick<CatalogueEntry, 'id' | 'installed'>): string {
    return entry.installed ? installedStoragePrefix(entry.id) : `etherpk-${entry.id}:`
}

/** What a release from the Extension Directory keeps its stored values under. */
export function installedStoragePrefix(id: string): string {
    return `etherpk-extension-data:${id}:`
}
