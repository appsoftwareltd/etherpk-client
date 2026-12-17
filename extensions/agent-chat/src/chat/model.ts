/**
 * An [[Agent Chat]] as the extension keeps it (ADR 0147): on this device only, in the graph's
 * records, until the person deletes it. A chat is made of turns, each one message: the person's, or
 * the model's answer to it. The turns are what the person may save into a document, each on its
 * own; nothing else of a chat ever enters the graph.
 *
 * In code the person's turn and the model's turn to it are kept together, as an `Exchange`, since
 * retrying, the model's name, the context sent and the history the model is given all belong to the
 * pair. Each half has its own saved flag, so a Save can keep either.
 */

/**
 * What a chat may read from the graph: its [[Context Grant]]. `block` is the outline around the
 * bullet the chat is open on: the bullet's ancestors and its siblings with what is under them.
 */
export type GrantLevel = 'nothing' | 'block' | 'document' | 'links' | 'graph'

/** The grants from the narrowest to the widest, the order a person picks from. */
export const GRANT_ORDER: readonly GrantLevel[] = ['nothing', 'block', 'document', 'links', 'graph']

/** How each grant is named where a person picks one. */
export const GRANT_LABELS: Record<GrantLevel, string> = {
    nothing: 'Nothing else',
    block: 'Block siblings and ancestors',
    document: 'This document',
    links: 'This document and its links',
    graph: 'The whole graph',
}

/** A line that says what each grant sends, for the picker. */
export const GRANT_HINTS: Record<GrantLevel, string> = {
    nothing: 'Only this chat is sent.',
    block: "This block's siblings and ancestors are sent with each message.",
    document: "The document's text is sent with each message.",
    links: 'The document and the documents it links to directly are sent with each message.',
    graph: 'The document and its links are sent, and the model can search and read any other document. Each one it reads is shown.',
}

/**
 * The grant a new chat starts on: the outline around the bullet it opened on, when that bullet
 * has siblings or ancestors to send, else the document (ADR 0147, amended 2026-10-16). `outline`
 * is what Block siblings and ancestors would send now, or null where the chat is on no bullet.
 */
export function openingGrant(outline: string | null): GrantLevel {
    return outline !== null && outline.trim() !== '' ? 'block' : 'document'
}

/**
 * Whether a message must hold a prompt to be sent. Under the outline, the document, or the
 * document and its links, what is sent may already hold the question, so Send works with the field
 * empty. Nothing else sends no notes, and the whole graph has no one place the question could be.
 */
export function needsPrompt(grant: GrantLevel): boolean {
    return grant === 'nothing' || grant === 'graph'
}

/** A grant's label as it reads inside a sentence: "this document". */
function grantPhrase(grant: GrantLevel): string {
    const label = GRANT_LABELS[grant]
    return label.charAt(0).toLowerCase() + label.slice(1)
}

/** What the message field says while it is empty: what Send will do. */
export function composerPlaceholder(grant: GrantLevel): string {
    return needsPrompt(grant) ? 'Prompt the agent' : `Send ${grantPhrase(grant)}`
}

/**
 * The person's turn as it is shown, titled and saved: what the person wrote, or for a turn sent
 * with no prompt, what was sent ("Sent this document"). A picture sent on its own reads as nothing.
 */
export function questionText(exchange: Pick<Exchange, 'question' | 'grant' | 'images'>): string {
    const written = exchange.question.trim()
    if (written !== '' || exchange.images.length > 0) return written
    return `Sent ${grantPhrase(exchange.grant)}`
}

/**
 * The message the model is given for a turn sent with no prompt: where the person's question is.
 * Under a grant that needs a prompt, only a picture can be sent with none, and the picture is it.
 */
export function promptlessMessage(grant: GrantLevel): string {
    switch (grant) {
        case 'block':
            return 'I have not written a message. The outline around this chat holds what I want: respond to it.'
        case 'document':
            return 'I have not written a message. This document holds what I want: respond to it.'
        case 'links':
            return 'I have not written a message. This document and the documents it links to hold what I want: respond to them.'
        default:
            return 'I have not written a message: respond to what I sent.'
    }
}

/** An image the person put in a message. */
export interface ChatImage {
    id: string
    name: string
    blob: Blob
}

/** One tool the model used while answering: a read of the graph, shown as a chip. */
export interface ToolUse {
    /** The chip's own id, unique within the answer. */
    id: string
    /**
     * The provider's id for the call, which its result names. Not unique across an answer's steps for
     * every provider: some local servers number each step's calls from 0 again.
     */
    callId: string
    /** What it did, in a few words: "Read Garden", "Searched for beans". */
    summary: string
    status: 'running' | 'done' | 'failed'
}

/** A page a web search answer drew on. */
export interface ChatSource {
    url: string
    title: string
}

export type ExchangeStatus = 'streaming' | 'done' | 'stopped' | 'failed'

/** The person's turn and the model's turn that answers it. */
export interface Exchange {
    id: string
    question: string
    images: ChatImage[]
    /** The reply's markdown, as much as has arrived. */
    answer: string
    /**
     * What a reasoning model streamed while it worked the answer out, shown while it thinks and
     * then folded away. Kept with the chat on the device, never saved into a document and never
     * sent back to a model.
     */
    reasoning?: string
    connectionId: string
    modelId: string
    /** The model's name as the picker showed it, kept so a saved chat can name it. */
    modelLabel: string
    /** What the question was sent with. */
    grant: GrantLevel
    /**
     * The documents sent whole with the question, and those left out for length, once known.
     * `excerpt`: only the outline around the chat's bullet was sent of the one document.
     * `unwritten`: the home is a Draft with no text yet, so nothing of it was sent.
     */
    context?: { included: string[]; leftOut: string[]; excerpt?: boolean; unwritten?: boolean }
    webSearch: boolean
    tools: ToolUse[]
    sources: ChatSource[]
    status: ExchangeStatus
    /** Why a failed answer failed, in the person's words. */
    error?: string
    askedAt: number
    /** Whether a Save has written the person's turn into a document. */
    questionSaved: boolean
    /** Whether a Save has written the model's turn into a document. */
    answerSaved: boolean
}

/** The turns of one exchange a Save keeps: the person's, the model's, or both. */
export interface SavePick {
    id: string
    question: boolean
    answer: boolean
}

/** One turn a Save can keep: the person's question, or the model's answer to it. */
export type TurnSide = 'question' | 'answer'

/** A way to tick the turns to save in one go: all of them, none, the person's or the model's. */
export type TickChoice = 'all' | 'none' | 'mine' | 'agents'

/** The choices as the save footer's list words them, each with the sides it ticks. It unticks the rest. */
export const TICK_CHOICES: readonly { value: TickChoice; label: string; sides: readonly TurnSide[] }[] = [
    { value: 'all', label: 'All', sides: ['question', 'answer'] },
    { value: 'none', label: 'None', sides: [] },
    { value: 'mine', label: 'Mine', sides: ['question'] },
    { value: 'agents', label: "Agent's", sides: ['answer'] },
]

/** What the list reads when the ticks are none of the choices: the person ticked turns one by one. */
export const TICKED_BY_HAND_LABEL = 'As ticked'

/**
 * The choices worth offering for `turns`. Where the model has no turn to save (every answer failed
 * or was stopped before any text), Mine ticks what All ticks and Agent's what None ticks, so the
 * list leaves those two out and no two of its rows do the same thing.
 */
export function tickChoicesFor(turns: readonly { side: TurnSide }[]): typeof TICK_CHOICES {
    return turns.some((turn) => turn.side === 'answer') ? TICK_CHOICES : TICK_CHOICES.filter((choice) => choice.value === 'all' || choice.value === 'none')
}

/** Which offered choice the ticks are exactly, or null where they are none of them. */
export function tickChoiceOf(turns: readonly { side: TurnSide; ticked: boolean }[]): TickChoice | null {
    return tickChoicesFor(turns).find((choice) => turns.every((turn) => turn.ticked === choice.sides.includes(turn.side)))?.value ?? null
}

/** Whether the model's turn is there to save: it has text, and is not still arriving. */
export function hasAnswer(exchange: Pick<Exchange, 'answer' | 'status'>): boolean {
    return exchange.status !== 'streaming' && exchange.answer.trim() !== ''
}

export interface Chat {
    id: string
    title: string
    /**
     * The document the chat was started in, by its name: its home. Null for a chat without a
     * document, one started in the Agent Chats View, which is saved into today's Journal Entry.
     */
    home: string | null
    /**
     * A [[Transient Chat]]: opened from a PDF, kept nowhere and listed nowhere, ended by closing it. It
     * has no home and reads nothing beyond itself. The person leaves with a copy of an answer.
     */
    transient?: boolean
    /** What the next message may read. */
    grant: GrantLevel
    /** The connection and model the next message goes to. */
    connectionId: string | null
    modelId: string | null
    /** Whether the next message may search the web, where web search is allowed. */
    webSearch: boolean
    exchanges: Exchange[]
    createdAt: number
    updatedAt: number
}

/**
 * What a [[Transient Chat]]'s message field starts with: the text selected in the PDF, then a blank
 * line for the caret, so a question typed there stays apart from it. Sending trims the blank line off.
 */
export function promptFromSelection(selected: string): string {
    return selected === '' ? '' : `${selected}\n\n`
}

/** A chat's title from its first message: the first line, cut short. */
export function titleFrom(question: string): string {
    const line = question.trim().split('\n')[0]?.trim() ?? ''
    if (line === '') return 'New chat'
    return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line
}

/** "Unsaved", or how many of the chat's turns, the person's and the model's, a Save has written. */
export function savedState(chat: Pick<Chat, 'exchanges'>): string {
    let saved = 0
    let turns = 0
    for (const exchange of chat.exchanges) {
        turns += hasAnswer(exchange) ? 2 : 1
        saved += Number(exchange.questionSaved) + Number(exchange.answerSaved && hasAnswer(exchange))
    }
    if (saved === 0) return 'Unsaved'
    return `Saved ${saved} of ${turns} ${turns === 1 ? 'turn' : 'turns'}`
}

/** A random id for a chat, an exchange or an image. */
export function newId(prefix: string): string {
    return `${prefix}-${crypto.randomUUID()}`
}

/** Today on this device as `YYYY-MM-DD`, asked at the moment of use (tabs stay open for days). */
export function todayOnDevice(now = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
