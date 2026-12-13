/**
 * The Extension API as an extension's frame may call it (ADR 0236): a table of methods, each one a
 * member of the extension's scoped context (`scoped-context.ts`), with the kinds of argument it takes
 * and the permission it needs.
 *
 * The scoped context still does what it does for an extension in the page: names sit under the
 * extension's id, registrations are taken back, a Proposed member refuses an extension that is not
 * built in. What this adds is that nothing reaches it but through this table, and that what a frame
 * sends is shaped here first: a registration is rebuilt from the fields the API names, each of the
 * kind the API gives it, so a frame cannot hand the Client's registries an object of its own making.
 */
import type { ChooseChoice, ChooseOptions, CommandBarButton, CommandMenuItem, ContextMenuItem, ExtensionContext, GraphSidebarButton, IndexUpdate, Keybinding, NoticeOptions, PromptOptions } from '@appsoftwareltd/etherpk-extension-api'

import { hostCovered } from '../consent'
import type { FrameMethods } from './frame-bridge'
import { declaredLinks, pastedLink } from './pasted-link'

export interface FrameMethodDeps {
    /** The extension's scoped context in the open graph. */
    context: ExtensionContext
    /** The extension's name, for what a refusal says. */
    name: string
    /** A value the extension stored or shared changed: tell every frame of the extension. */
    changed(copy: 'storage' | 'shared'): void
    /** What the extension's parts share while the graph is open, by key. */
    shared: Record<string, unknown>
    /** Run once the page has drawn with a new theme and every frame has its new tokens. */
    afterTheme(run: () => void): void
    /** The graph's links, read once for every frame of the extension until the index changes. */
    linkGraph(): ReturnType<ExtensionContext['index']['linkGraph']>
    /** The hosts the extension's manifest names. */
    hosts: readonly string[]
    /** The permissions the extension's manifest names. */
    permissions: readonly string[]
    /** Open an address in a new browser tab, with nothing of the page handed to it. */
    openTab(href: string): void
    /** Whether a person has just pressed something, in the page or in a frame. */
    pressed(): boolean
    /** Put text on the clipboard, for the person. */
    copyText(text: string): void | Promise<void>
}

/** The most text an extension may put on the clipboard at once. */
const CLIPBOARD_TEXT_MAX = 100_000

/** A prompt's check as a frame declares it: the answer is one link under a declared address. */
function declaredValidate(raw: unknown): ((value: string) => string | undefined) | undefined {
    if (raw === undefined || raw === null) return undefined
    if (typeof raw !== 'object') throw new Error("A prompt's validate, from an extension in frames, is { links, message }: a function cannot be asked at each key.")
    const { links, message } = raw as Fields
    if (typeof message !== 'string' || message.trim() === '') throw new Error("A prompt's validate needs the message said for a wrong answer.")
    const declared = declaredLinks(links)
    return (value) => (pastedLink(value, declared) === null ? message : undefined)
}

/** An https address with no name or password, or null for anything else. */
function plainLink(href: string): URL | null {
    try {
        const url = new URL(href)
        return url.protocol === 'https:' && url.username === '' && url.password === '' ? url : null
    } catch {
        return null
    }
}

/**
 * What an extension asked to open in a new tab: `open` where its site is a host the manifest names,
 * and otherwise `elsewhere`, the address when it is one a person could go to themselves.
 */
function linkAsked(href: string, hosts: readonly string[]): { open: string } | { elsewhere: URL | null } {
    const url = plainLink(href)
    return url && hostCovered(url.origin, hosts) ? { open: url.href } : { elsewhere: url }
}

type Fields = Record<string, unknown>
type Callback = (...args: unknown[]) => Promise<unknown>

const KIND_WORDS = { text: 'text', number: 'a number', boolean: 'true or false', data: 'data', texts: 'a list of text', 'text-or-boolean': 'text, true or false' } as const
type FieldKind = keyof typeof KIND_WORDS

/** Whether a field's value is of each kind. */
const FITS: Record<FieldKind, (value: unknown) => boolean> = {
    data: () => true,
    text: (value) => typeof value === 'string',
    number: (value) => typeof value === 'number' && Number.isFinite(value),
    boolean: (value) => typeof value === 'boolean',
    texts: (value) => Array.isArray(value) && value.every((entry) => typeof entry === 'string'),
    'text-or-boolean': (value) => typeof value === 'string' || typeof value === 'boolean',
}

/** The fields of `from` that `kinds` names, each kept only when it is of its kind. A missing field stays missing. */
function shaped<T>(from: Fields, kinds: Record<string, FieldKind>): T {
    const out: Fields = {}
    for (const [field, kind] of Object.entries(kinds)) {
        const value = Object.hasOwn(from, field) ? from[field] : undefined
        if (value === undefined || value === null) continue
        if (!FITS[kind](value)) throw new Error(`"${field}" is not ${KIND_WORDS[kind]}.`)
        out[field] = value
    }
    return out as T
}

/** A View as a frame names it: its kind and what it is about. */
const viewRef = (from: unknown) => shaped<{ kind: string; target: string }>({ target: '', ...(from as Fields) }, { kind: 'text', target: 'text' })
const paneOptions = (from: unknown) => (from === undefined || from === null ? undefined : shaped<{ inPaneOf?: string; beside?: string; line?: number }>(from as Fields, { inPaneOf: 'text', beside: 'text', line: 'number' }))

/** What a callback into a frame fails with when the frame has stopped, or took the callback back: nothing to report. */
const GONE = [' has stopped.', ' stopped before it answered.', 'That callback was taken back.']

/**
 * What to do when a function of an extension's, run by the Client, fails: write why in the console
 * with the extension's name, unless its frame has stopped, which is no fault.
 */
export function reportFault(name: string, what: string): (error: unknown) => void {
    return (error) => {
        const message = error instanceof Error ? error.message : String(error)
        if (GONE.some((ending) => message.endsWith(ending))) return
        console.error(`[extensions] ${name}: ${what} failed`, error)
    }
}

/** The Events that name a document or a concept: heard only by an extension that may read documents. */
const NAMING_EVENTS: ReadonlySet<string> = new Set(['document:active-changed', 'concept:renamed', 'document:deleted'])

export function frameMethods(deps: FrameMethodDeps): FrameMethods {
    const { context } = deps
    const data = (value: unknown) => value
    return {
        'commands.register': {
            args: ['text', 'callback'],
            adds: true,
            run: (args, tools) => tools.keep(context.commands.register(args[0] as string, (arg) => (args[1] as Callback)(arg))),
        },
        'commands.execute': { args: ['text', 'data'], run: (args) => context.commands.execute(args[0] as string, args[1]) },
        notify: {
            args: ['text', 'object?'],
            run(args) {
                const action = (args[1] as { action?: Fields } | undefined)?.action
                const options: NoticeOptions | undefined =
                    action && typeof action.label === 'string' && typeof action.run === 'function' ? { action: { label: action.label, run: () => void (action.run as Callback)().catch((error: unknown) => console.error(`[extensions] ${deps.name}: its notice's action failed`, error)) } } : undefined
                context.notify(args[0] as string, options)
            },
        },
        'views.setBadge': { args: ['text', 'number?', 'text?'], run: (args) => context.views.setBadge(args[0] as string, (args[1] as number | null | undefined) ?? null, (args[2] as string | undefined) ?? undefined) },
        'contextMenu.register': {
            args: ['object'],
            adds: true,
            run: (args, tools) =>
                tools.keep(context.contextMenu.register(shaped<ContextMenuItem>(args[0] as Fields, { id: 'text', label: 'text', order: 'number', command: 'text', icon: 'text', separatorBefore: 'text-or-boolean', danger: 'boolean', when: 'text' }))),
        },
        'commandMenu.register': {
            args: ['object'],
            adds: true,
            run: (args, tools) =>
                tools.keep(
                    context.commandMenu.register(shaped<CommandMenuItem>(args[0] as Fields, { id: 'text', title: 'text', detail: 'text', icon: 'text', group: 'text', order: 'number', keywords: 'texts', when: 'text', actsOnText: 'boolean', command: 'text', args: 'data' })),
                ),
        },
        'commandBar.register': {
            args: ['object'],
            adds: true,
            run: (args, tools) => tools.keep(context.commandBar.register(shaped<CommandBarButton>(args[0] as Fields, { id: 'text', title: 'text', icon: 'text', pinned: 'boolean', files: 'texts', command: 'text', args: 'data' }))),
        },
        'graphSidebar.register': {
            args: ['object'],
            adds: true,
            run: (args, tools) => tools.keep(context.graphSidebar.register(shaped<GraphSidebarButton>(args[0] as Fields, { id: 'text', title: 'text', description: 'text', icon: 'text', order: 'number', when: 'text', command: 'text', args: 'data' }))),
        },
        'keybindings.register': {
            args: ['object'],
            adds: true,
            run: (args, tools) => tools.keep(context.keybindings.register(shaped<Keybinding>(args[0] as Fields, { key: 'text', command: 'text', label: 'text', group: 'text' }))),
        },
        // The icon as SVG text, which a frame puts in its own page. The Client's own table, or the
        // extension's manifest icon, which the Client sanitizes: never markup a frame sent.
        'icons.svg': { args: ['text', 'object?'], run: (args) => String(context.icons.svg(args[0] as string, args[1] === undefined || args[1] === null ? undefined : shaped<{ size?: number; strokeWidth?: number; label?: string }>(args[1] as Fields, { size: 'number', strokeWidth: 'number', label: 'text' }))) },
        'conditions.set': { args: ['text', 'data'], run: (args) => context.conditions.set(args[0] as string, (args[1] ?? null) as string | number | boolean | null) },
        'events.on': {
            args: ['text', 'callback'],
            adds: true,
            run(args, tools) {
                if (NAMING_EVENTS.has(args[0] as string) && !deps.permissions.includes('documents.read')) {
                    throw new Error(`Hearing "${args[0] as string}" needs the permission "documents.read", which the manifest of ${deps.name} does not name.`)
                }
                const tell = (payload: unknown) => void (args[1] as Callback)(payload).catch(reportFault(deps.name, `its listener of "${args[0] as string}"`))
                // A frame draws with tokens the page copies in, so it hears the theme change once it has the new ones.
                tools.keep(context.events.on(args[0] as never, (payload: unknown) => (args[0] === 'theme:changed' ? deps.afterTheme(() => tell(payload)) : tell(payload))))
            },
        },
        'index.allConcepts': { args: [], permission: 'documents.read', run: () => context.index.allConcepts() },
        'index.linkGraph': { args: [], permission: 'documents.read', run: () => deps.linkGraph() },
        'index.onUpdated': {
            args: ['callback'],
            adds: true,
            permission: 'documents.read',
            // The update's sets cross as lists, which the Frame Runtime makes sets of again.
            run: (args, tools) =>
                tools.keep(
                    context.index.onUpdated((update: IndexUpdate) => {
                        void (args[0] as Callback)({ full: update.full, changedConceptKeys: [...update.changedConceptKeys], backlinkTargetsChanged: [...update.backlinkTargetsChanged], mapsChanged: update.mapsChanged }).catch(reportFault(deps.name, 'its listener of index updates'))
                    }),
                ),
        },
        'documents.list': { args: ['object?'], permission: 'documents.read', run: (args) => context.documents.list(args[0] as never) },
        'documents.read': { args: ['text'], permission: 'documents.read', run: (args) => context.documents.read(args[0] as string) },
        'documents.links': { args: ['text'], permission: 'documents.read', run: (args) => context.documents.links(args[0] as string) },
        'documents.search': { args: ['text', 'object?'], permission: 'documents.read', run: (args) => context.documents.search(args[0] as string, args[1] as never) },
        'documents.backlinks': { args: ['text'], permission: 'documents.read', run: (args) => context.documents.backlinks(args[0] as string) },
        'documents.formatGuide': { args: [], run: () => context.documents.formatGuide() },
        'documents.tasks': { args: ['object?'], permission: 'documents.read', run: (args) => context.documents.tasks(args[0] as never) },
        'records.get': { args: ['text'], run: (args) => context.records.get(args[0] as string) },
        'records.set': { args: ['text', 'data'], run: (args) => context.records.set(args[0] as string, args[1]) },
        'records.remove': { args: ['text'], run: (args) => context.records.remove(args[0] as string) },
        'records.keys': { args: [], run: () => context.records.keys() },
        'layout.openView': { args: ['object', 'object?'], run: (args) => context.layout.openView(viewRef(args[0]), paneOptions(args[1])) },
        'layout.closeView': { args: ['object'], run: (args) => context.layout.closeView(viewRef(args[0])) },
        'layout.reveal': { args: ['text'], run: (args) => context.layout.reveal(args[0] as string) },
        'layout.openDocument': { args: ['text', 'object?'], run: (args) => context.layout.openDocument(args[0] as string, paneOptions(args[1])) },
        // A new tab at a declared host, which the extension could already send to. Only on a press:
        // a tab is the person's to ask for, never an extension's to open by itself.
        'layout.openLink': {
            args: ['text'],
            run(args) {
                const asked = linkAsked(args[0] as string, deps.hosts)
                if ('open' in asked) {
                    if (!deps.pressed()) throw new Error(`${deps.name} opens a link only when a person presses something.`)
                    return deps.openTab(asked.open)
                }
                // A link the person pressed, to a site the extension did not name: it is not opened for
                // the extension, and the person is told, with the link to take there themselves.
                const elsewhere = asked.elsewhere
                if (elsewhere && deps.pressed()) {
                    context.notify(`${deps.name} can't open ${elsewhere.host}. An extension opens links only at the sites it named when you installed it.`, {
                        action: { label: 'Copy link', run: () => deps.copyText(elsewhere.href) },
                    })
                }
                throw new Error(`${deps.name} opens links only at the hosts its manifest names, by https.`)
            },
        },
        'concepts.canonicalName': { args: ['text'], permission: 'documents.read', run: (args) => context.concepts.canonicalName(args[0] as string) },
        'shared.set': {
            args: ['text', 'data'],
            run(args) {
                if (args[1] === null || args[1] === undefined) delete deps.shared[args[0] as string]
                else deps.shared[args[0] as string] = args[1]
                deps.changed('shared')
            },
        },
        'storage.set': {
            args: ['text', 'data'],
            run(args) {
                context.storage.set(args[0] as string, data(args[1]))
                deps.changed('storage')
            },
        },
        'storage.remove': {
            args: ['text'],
            run(args) {
                context.storage.remove(args[0] as string)
                deps.changed('storage')
            },
        },
        // What changes with the person's settings is pushed by `frame-copies.ts`, which listens to them.
        'personStorage.set': { args: ['text', 'data'], run: (args) => context.personStorage.set(args[0] as string, args[1]) },
        'personStorage.remove': { args: ['text'], run: (args) => context.personStorage.remove(args[0] as string) },
        'settings.set': { args: ['text', 'text?'], run: (args) => context.settings.set(args[0] as string, (args[1] as string | null | undefined) ?? null) },
        // A sign-in window carries what its address holds to that site: only a site the manifest names.
        'auth.authorize': {
            args: ['text'],
            permission: 'sign-in',
            run(args) {
                if (!('open' in linkAsked(args[0] as string, deps.hosts))) throw new Error(`${deps.name} signs in only at the hosts its manifest names, by https.`)
                return context.auth.authorize(args[0] as string)
            },
        },
        'editor.insertBlock': { args: ['text', 'object?'], permission: 'documents.write', run: (args) => context.editor.insertBlock(args[0] as string, args[1] === undefined || args[1] === null ? undefined : shaped<{ focus?: boolean }>(args[1] as Fields, { focus: 'boolean' })) },
        // Text onto the person's clipboard, as a Copy button puts it. Only on a press: what is on the
        // clipboard is the person's, and an extension that wrote there by itself could put anything
        // in the way of their next paste.
        'clipboard.writeText': {
            args: ['text'],
            permission: 'clipboard.write',
            async run(args) {
                const text = args[0] as string
                if (text.length > CLIPBOARD_TEXT_MAX) throw new Error(`${deps.name} tried to copy more text than the clipboard is given at once.`)
                if (!deps.pressed()) throw new Error(`${deps.name} copies to the clipboard only when a person presses something.`)
                await deps.copyText(text)
            },
        },
        // The Client asks a prompt's `validate` at each key, which no frame can answer in time: a
        // frame declares the links a right answer is one of, and the check is made here.
        'dialogs.prompt': {
            args: ['object'],
            run(args) {
                // A question in the Client's own dialog is the answer to something the person did, never raised by itself.
                if (!deps.pressed()) throw new Error(`${deps.name} asks a question only when a person presses something.`)
                const asked = args[0] as Fields
                const validate = declaredValidate(asked.validate)
                return context.dialogs.prompt({
                    ...shaped<PromptOptions>(asked, { title: 'text', label: 'text', hint: 'text', multiline: 'boolean', placeholder: 'text', value: 'text', submitLabel: 'text' }),
                    ...(validate ? { validate } : {}),
                })
            },
        },
        'dialogs.choose': {
            args: ['object'],
            run(args) {
                if (!deps.pressed()) throw new Error(`${deps.name} asks a question only when a person presses something.`)
                const asked = args[0] as Fields
                const choices = Array.isArray(asked.choices) ? asked.choices.map((choice) => shaped<ChooseChoice>(choice as Fields, { value: 'text', label: 'text' })) : []
                return context.dialogs.choose({ ...shaped<Omit<ChooseOptions, 'choices'>>(asked, { title: 'text', message: 'text', label: 'text', value: 'text', submitLabel: 'text' }), choices })
            },
        },
    }
}
