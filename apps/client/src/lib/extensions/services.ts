/**
 * What the extension host is given to build each extension's context (ADR 0121): the open graph's
 * registries and questions, and what holds for the Client's whole run. The workspace supplies
 * them; the host never reaches into the workspace itself.
 */
import type { BlockPlace, InPlaceOrJournal } from '#lib/document/journal-placement.js'
import type {
    ExtensionAssets,
    ExtensionAuth,
    ExtensionConcepts,
    ExtensionDocuments,
    ExtensionEmbeddedEditors,
    ExtensionGraphRecords,
    ExtensionPersonalRecords,
    ExtensionQuotes,
    ExtensionIndex,
    ExtensionLayout,
    ExtensionNameFilters,
    InlinePanel,
    InlinePanelOptions,
    Keybinding,
    MenuTask,
    NoticeOptions,
} from '@appsoftwareltd/etherpk-extension-api'

import type { CommandRegistry, ContributionRegistry, EventBus } from '#lib/surface/index.js'
import type { ClientDialogs } from './dialogs'
import type { PersonSettings } from '#lib/person-settings/person-settings.js'
import type { TrustedMarkup } from '#lib/security/trusted-types.js'

/** The key chords the workspace listens for, which extensions add to. */
export interface KeybindingTable {
    /** Add a chord. Throws if the Client or an extension binds the same chord already. */
    add(binding: Keybinding): () => void
}

/** One open graph, as far as the extension host may reach it. */
export interface GraphServices {
    graphId: string
    commands: CommandRegistry
    contributions: ContributionRegistry
    events: EventBus
    index: ExtensionIndex
    layout: ExtensionLayout
    concepts: ExtensionConcepts
    keybindings: KeybindingTable
    /** Show a notice in the Client's rail, with one button when `options.action` names one. */
    notify(text: string, options?: NoticeOptions): void
    /**
     * The task a Context Menu target stands on (`menuTargetTask` in `agent-instruction-commands.ts`), or
     * null: what `context.contextMenu.taskOf` answers.
     */
    menuTask(target: unknown): MenuTask | null
    /**
     * Whether a concept names a [[Protected Document]], locked or not: what keeps a Protected
     * Document's text from an extension's menu rows and embedded editors (`protected-reach.ts`).
     */
    isProtected(concept: string): boolean
    /** The graph's documents as a language model may read them, protected ones left out (`agent-read`). */
    documents: ExtensionDocuments
    /** One extension's records for this graph on this device (`graph-records.ts`). */
    records(extensionId: string): ExtensionGraphRecords
    /** The extension's [[Personal Records]] in this graph. */
    personalRecords(extensionId: string): ExtensionPersonalRecords
    /** Drawing blocks read-only, as the Backlinks list does. */
    quotes: ExtensionQuotes
    /** Drawing the Tasks View's concept box (`name-filters.svelte.ts`). */
    nameFilters: ExtensionNameFilters
    /** Drawing the document editor in an extension's element, on a draft or a task's part (`embedded-editors.svelte.ts`). */
    embeddedEditors: ExtensionEmbeddedEditors
    /** Images kept as this graph's assets (`extension-assets.ts`). */
    assets: ExtensionAssets
    /** The editor the person is working in, as far as an extension may reach it. */
    editor: {
        /** Put a block at the caret (`block-insert.ts`). False where nothing was put in. */
        insertBlock(text: string, options?: { focus?: boolean }): boolean
        /** Draw a panel beneath the caret's line or the last line (`inline-panels.ts`). Null where none can go. */
        openPanel(options: InlinePanelOptions & { at?: 'caret' | 'end' | 'caret-or-end' }): InlinePanel | null
        /** The Block at the caret, where an extension may make something of it (`caret-block-at.ts`), a Protected Document's never. */
        blockAtCaret(): BlockPlace | null
        /** Write lines (at the left margin) in place of a Block read, or to today's journal when it changed (`journal-placement.ts`). */
        replaceBlock(place: BlockPlace, lines: string[]): Promise<InPlaceOrJournal>
    }
    /** Today's Journal Entry: bullets written at its end, or under the Block linking `concept`. Answers the day. */
    journal: {
        add(text: string, concept: string | null): Promise<string>
    }
}

/** What holds for the Client's whole run, whichever graph is open. */
export interface ClientServices {
    /** The Client's version, `x.y.z`. */
    clientVersion: string
    /** A development build, where tests may reach into an extension. */
    dev: boolean
    /** True while the dark theme shows. */
    isDark(): boolean
    /**
     * One of the Client's icons, or one an extension's manifest added, as trusted SVG markup
     * (ADR 0130): an extension's own is sanitized first.
     */
    iconSvg(name: string, options?: { size?: number; strokeWidth?: number; label?: string }): TrustedMarkup
    /** Where extensions keep their own values on this device; none where storage is refused. */
    storage: Storage | undefined
    /**
     * The person's settings, Extension Settings among them (ADR 0134), and the records extensions
     * keep with the person (ADR 0140).
     */
    settings: Pick<PersonSettings, 'get' | 'keys' | 'set' | 'subscribe'>
    /** The dialogs the Client draws for an extension (`dialogs.ts`), each naming the extension that asks. */
    dialogs: ClientDialogs
    /** Signing in to another service in a popup, through the Client's one return page (`sign-in.ts`). */
    signIn: ExtensionAuth
}
