/**
 * Everything [[Agent Chat]] adds to a graph (ADR 0147), through the context it is started with:
 *
 * - `/Agent` in the Command Menu, and the Command it runs (`agent-chat.open`, also on Alt+A),
 *   which opens a chat beneath the caret's line: inline on a desktop; on a phone, over the whole
 *   window, with a short line in the document where `/Agent` was typed;
 * - the Agent button pinned to the phone's Command Bar, which opens a chat at the caret while the
 *   person is typing in the document, and at its end otherwise;
 * - a [[Transient Chat]] from a PDF's or an EBook's tab: that button on a phone, the same button floating
 *   over the tab on a desktop, or Alt+A, with the text selected in it as its first message;
 * - the [[Agent Chats View]], a resident of the Primary Sidebar, where a chat without a document is
 *   started, and Alt+A starts one when no document is open;
 * - what keeps the chats right as the graph changes: a renamed home is followed, and a deleted one
 *   leaves its chats without a document.
 *
 * `/Agent` on a line with text opens the chat with that text in its message field, not yet sent.
 *
 * The Client takes all of it back when the graph closes or the extension is switched off, and the
 * chats are kept on the device as they change. The Svelte parts arrive as `ui`, so this module is
 * tested in Node without compiling a component.
 */
import type { ActiveFile, ExtensionContext, InlinePanel, ViewContribution } from '@appsoftwareltd/etherpk-extension-api'

import { AgentChats } from './chat/chats.svelte'
import type { Chat } from './chat/model'
import { promptFromSelection, todayOnDevice } from './chat/model'
import { chatStore } from './chat/store'
import type { ChatActions } from './ui/actions'
import { openingHeight, STUB_HEIGHT } from './ui/heights'
import type { ChatSession } from './ui/session.svelte'

export const CHATS_VIEW = 'agent-chat.chats'
/** Shows the list of chats. Named in the manifest, so the Client can say how to re-open it. */
export const CHATS_COMMAND = 'agent-chat.showChats'
export const OPEN_COMMAND = 'agent-chat.open'
/** The workspace's Command that opens a graph's settings at the Agents tab. */
export const AGENTS_SETTINGS_COMMAND = 'agents.settings'

/**
 * What the person is told wherever a chat cannot be: where one is asked for and will not open, and
 * when the Client closes one because its document turned out to be such a place.
 */
const NOT_AVAILABLE = 'Agent opens only where you can edit document content. It is not enabled for protected documents, code blocks or tables.'

/** What one `/Agent` opening is drawn with. */
export interface OpeningProps {
    chats: AgentChats
    home: string
    session: ChatSession
    where: 'inline' | 'window'
    panel: InlinePanel | null
    actions: ChatActions
    onChoose(chat: Chat): void
    onNew(): void
    onClose(): void
    /** After a Save from the window on a phone: back to the document. */
    onSaved?(): void
    /** What the chat's message field starts with: the text of the line `/Agent` was typed on. */
    prompt?: string
}

export interface AgentChatUi {
    /** A session for one opening: which chat it shows. */
    session(chatId: string | null): ChatSession
    /** The Agent Chats View. */
    view(chats: AgentChats, actions: ChatActions, active: { get(): string | null; subscribe(listener: () => void): () => void }): ViewContribution
    /** An opening drawn inline, or over the window. */
    opening(host: HTMLElement, props: OpeningProps): { destroy(): void }
    /** A [[Transient Chat]], over the window or in a dialog. */
    transient(host: HTMLElement, props: { chats: AgentChats; chatId: string; prompt: string; fileNoun: string; openDocument(name: string): void; openSettings(): void }): { destroy(): void }
    /** The short line left in the document on a phone. */
    stub(host: HTMLElement, props: { chats: AgentChats; session: ChatSession; onOpen(): void; onClose(): void }): { destroy(): void }
}

/** Resolve once `test` holds, or false after `timeoutMs`. */
function until(test: () => boolean, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
        const started = Date.now()
        const poll = () => {
            if (test()) resolve(true)
            else if (Date.now() - started > timeoutMs) resolve(false)
            else setTimeout(poll, 50)
        }
        poll()
    })
}

export function registerAgentChat(context: ExtensionContext, ui: AgentChatUi): AgentChats {
    const key = (name: string) => context.concepts.key(name)
    const chats = new AgentChats({
        documents: context.documents,
        assets: context.assets,
        store: chatStore(context.records),
        personStorage: context.personStorage,
        storage: context.storage,
        documentExists: (name) => context.index.allConcepts().some((candidate) => (candidate.kind === 'page' || candidate.kind === 'journal') && candidate.key === key(name)),
    })
    void chats.load()

    // A home deleted or made: whether a chat has a document is asked again.
    context.index.onUpdated(() => chats.documentsChanged())
    context.events.on('documents:changed', () => chats.documentsChanged())
    context.events.on('concept:renamed', ({ from, to }) => chats.conceptRenamed(from, to))

    const actions: ChatActions = {
        openDocument: (name) => context.layout.openDocument(name),
        openSettings: () => void context.commands.execute(AGENTS_SETTINGS_COMMAND, { extension: 'agent-chat' }).catch(() => context.notify('Open Settings, then Agents, to add a model connection.')),
        openInView(chatId) {
            chats.selected = chatId
            context.layout.reveal(CHATS_VIEW)
        },
        startWithoutDocument() {
            chats.selected = chats.create(null).id
            context.layout.reveal(CHATS_VIEW)
        },
        async saveTarget(chatId) {
            const open = chats.inline.get(chatId)
            if (open?.isOpen) return open
            const chat = chats.get(chatId)
            if (!chat) return null
            // The home document, or for a chat without one today's Journal Entry (a Draft until the
            // block is written), opened if it is not the one in front, with the chat beneath its last
            // line: where the saved turns land, in view. Asked for now: a tab stays open for days.
            const target = chat.home !== null && !chats.withoutDocument(chat) ? chat.home : todayOnDevice()
            if (context.layout.activeDocument() !== target) {
                context.layout.openDocument(target)
                if (!(await until(() => context.layout.activeDocument() === target, 4000))) return null
                await new Promise((resolve) => setTimeout(resolve, 100))
            }
            return openChat({ at: 'end', chatId, showWindow: false })
        },
    }

    /**
     * Open a chat in the document the person is working in: a new one, or the picker when the
     * document has chats to resume or chats are waiting for a document, or a given chat.
     */
    function openChat(options: { at: 'caret' | 'end' | 'caret-or-end'; chatId?: string; showWindow?: boolean }): InlinePanel | null {
        const home = context.layout.activeDocument()
        if (!home) {
            // No document to start in: a chat without one, in the Agent Chats View.
            actions.startWithoutDocument()
            return null
        }
        const desktop = context.layout.isDesktop()
        const anything = chats.chatsFor(home).length + chats.withoutDocuments().length > 0
        const session = ui.session(options.chatId ?? (anything ? null : chats.create(home).id))
        let panel: InlinePanel | null = null
        let window: { close(): void } | null = null

        const track = () => {
            if (panel && session.chatId) chats.inline.set(session.chatId, panel)
        }
        // The line's text, read as the panel draws: what the chat's field starts with, once.
        let prompt = ''
        const onChoose = (chat: Chat) => {
            if (chats.withoutDocument(chat)) chats.rehome(chat.id, home)
            session.chatId = chat.id
            track()
        }
        const onNew = () => {
            session.chatId = chats.create(home).id
            track()
            chats.startWhereOpen(session.chatId)
        }
        const openWindow = () => {
            window = context.layout.openWindow({
                title: 'Agent Chat',
                mount: (host, opened) => {
                    // Going somewhere else from a chat over the whole window closes it, so the
                    // person sees where they went rather than the chat still in front of it.
                    const leaving: ChatActions = {
                        ...actions,
                        openSettings() {
                            opened.close()
                            actions.openSettings()
                        },
                        openDocument(name) {
                            opened.close()
                            actions.openDocument(name)
                        },
                    }
                    const opening = ui.opening(host, { chats, home, session, where: 'window', panel, actions: leaving, onChoose, onNew, onClose: () => opened.close(), onSaved: () => opened.close(), prompt })
                    // A window opened again from the stub shows what the person left, not the line again.
                    prompt = ''
                    return opening
                },
                onClose: () => {
                    window = null
                },
            })
        }

        panel = context.editor.openPanel({
            at: options.at,
            // Compact until the chat has a question, then taller (ChatHost resizes it as that changes).
            height: desktop ? openingHeight(chats, session.chatId, home) : STUB_HEIGHT,
            mount: (host, opened) => {
                // Not for a chat opened to be saved into: it was not asked for on a line.
                if (!options.chatId) prompt = opened.lineText() ?? ''
                if (!desktop) return ui.stub(host, { chats, session, onOpen: openWindow, onClose: () => opened.close() })
                const opening = ui.opening(host, { chats, home, session, where: 'inline', panel: opened, actions, onChoose, onNew, onClose: () => opened.close(), prompt })
                prompt = ''
                return opening
            },
            onClose: (reason) => {
                for (const [chatId, open] of chats.inline) if (open === panel) chats.inline.delete(chatId)
                window?.close()
                // A chat closed with nothing asked in it is not kept.
                if (session.chatId) chats.discardIfEmpty(session.chatId)
                // Closed by the Client, not the person: its document can hold no chat now, as one
                // found to be protected after the chat opened. Say why, or the chat is simply gone.
                if (reason === 'unavailable') context.notify(NOT_AVAILABLE)
            },
        })
        if (!panel) {
            context.notify(NOT_AVAILABLE)
            return null
        }
        track()
        // A new chat reads the outline around its bullet when there is one, else the document.
        if (session.chatId && !options.chatId) chats.startWhereOpen(session.chatId)
        if (!desktop && options.showWindow !== false) openWindow()
        panel.focus()
        return panel
    }

    context.views.register(CHATS_VIEW, ui.view(chats, actions, { get: () => context.layout.activeDocument(), subscribe: (listener) => context.events.on('document:active-changed', listener) }))
    /**
     * A [[Transient Chat]] about the PDF or EBook in front, with the text selected in it as its first message.
     * A dialog on a desktop, where the file stays in view behind it, and the whole window on a phone.
     */
    function askAboutFile(file: ActiveFile) {
        const chat = chats.createTransient()
        context.layout.openWindow({
            title: 'Agent Chat',
            size: context.layout.isDesktop() ? 'dialog' : 'whole',
            // A stray click must not throw away a question and an answer that exist nowhere else.
            closesOnOutsideClick: () => (chats.get(chat.id)?.exchanges.length ?? 0) === 0,
            mount: (host, opened) =>
                ui.transient(host, {
                    chats,
                    chatId: chat.id,
                    prompt: promptFromSelection(file.selectedText),
                    fileNoun: file.type === 'epub' ? 'EBook' : 'PDF',
                    openDocument(name) {
                        opened.close()
                        actions.openDocument(name)
                    },
                    openSettings() {
                        opened.close()
                        actions.openSettings()
                    },
                }),
            onClose: () => {
                chats.endTransient(chat.id)
                file.restoreSelection()
            },
        })
    }

    context.commands.register(OPEN_COMMAND, (arg) => {
        const file = context.layout.activeFile()
        if (file) {
            if (file.type === 'pdf' || file.type === 'epub') askAboutFile(file)
            else context.notify('An Agent Chat cannot read this file. Open a document, a PDF or an EBook to ask about it.')
            return
        }
        // The Command Bar's button asks for `caret-or-end`: pressed from outside the text, it has no caret to mean.
        const at = (arg as { at?: unknown } | undefined)?.at === 'caret-or-end' ? 'caret-or-end' : 'caret'
        openChat({ at })
    })
    context.commandBar.register({ id: 'agent-chat.bar', title: 'Agent Chat', icon: 'agent-chat', command: OPEN_COMMAND, args: { at: 'caret-or-end' }, pinned: true, files: ['pdf', 'epub'] })
    context.commandMenu.register({
        id: 'agent-chat.agent',
        title: 'Agent',
        detail: 'Ask a language model about this document',
        icon: 'agent-chat',
        // With the Views a person opens from here. No `order`: after every row of the group that has one.
        group: 'Go to',
        keywords: ['ai', 'chat', 'ask', 'model', 'assistant'],
        when: (editor) => !editor.protectedDocument && editor.bodyWritable,
        command: OPEN_COMMAND,
    })
    // The list of chats, shown as the other Sidebar Views are: C for chats. The find box has its own
    // Alt+C while the keyboard is in it, as it has Alt+R.
    context.commands.register(CHATS_COMMAND, () => context.layout.reveal(CHATS_VIEW))
    try {
        context.keybindings.register({ key: 'Alt+C', command: CHATS_COMMAND, label: 'Agent Chat', group: 'Sidebars' })
    } catch {
        // Another extension took the chord: the list is still in Sidebar views.
    }
    try {
        context.keybindings.register({ key: 'Alt+A', command: OPEN_COMMAND, label: 'Ask an agent about this document', group: 'Agent Chat' })
    } catch {
        // Another extension took the chord: /Agent and the command menu still open a chat.
    }
    return chats
}
