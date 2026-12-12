/**
 * What an App Frame and the page around it say to each other (ADR 0219). The frame holds anyone's
 * script, so everything it says is checked here before the Client acts on it, as stored data is.
 */
import { clampAppHeight } from './app-block'

/** The mark every message carries, so other messages on the page are passed over. */
export const APP_MESSAGE_MARK = 1

/**
 * The origin a message from an App Frame arrives with. A document with no origin is written "null",
 * and the page an App Frame opens has none, because its own response sandboxes it.
 */
export const APP_FRAME_ORIGIN = 'null'

/**
 * Whether a message that arrived with `origin` is an App Frame's. A page in the frame that speaks
 * from any origin came without its sandbox, and must never be handed an app.
 */
export function fromAppFrame(origin: string): boolean {
    return origin === APP_FRAME_ORIGIN
}

/** The longest error text kept from an app. */
export const APP_ERROR_MAX = 300

/** What the Client says to the page at `APP_FRAME_PATH`: the one document it becomes. */
export interface AppDocumentMessage {
    etherpkApp: typeof APP_MESSAGE_MARK
    type: 'document'
    html: string
}

export type AppFrameMessage =
    /** The frame's page has loaded and waits for a document. */
    | { type: 'ready' }
    /** The app's document has loaded and its scripts have run once. */
    | { type: 'started' }
    /** How tall the app's content is, in CSS pixels, already held to what a frame may be. */
    | { type: 'height'; height: number }
    /** A script in the app failed. The text is the app's own and is shown as text, never as markup. */
    | { type: 'error'; message: string }

type Fields = Record<string, unknown>

const READERS: Record<string, (message: Fields) => AppFrameMessage | null> = {
    ready: () => ({ type: 'ready' }),
    started: () => ({ type: 'started' }),
    height: (message) => (typeof message.height === 'number' && Number.isFinite(message.height) ? { type: 'height', height: clampAppHeight(message.height) } : null),
    error: (message) => (typeof message.message === 'string' ? { type: 'error', message: plainText(message.message).slice(0, APP_ERROR_MAX) } : null),
}

/** Text with its control characters taken out, so an app's words cannot break a line of the page. */
function plainText(text: string): string {
    let plain = ''
    for (const char of text) {
        const code = char.codePointAt(0) ?? 0
        plain += code < 0x20 || code === 0x7f ? ' ' : char
    }
    return plain.trim()
}

/** A message from an App Frame, checked, or null for anything else. */
export function readAppFrameMessage(raw: unknown): AppFrameMessage | null {
    if (typeof raw !== 'object' || raw === null) return null
    const message = raw as Fields
    if (message.etherpkApp !== APP_MESSAGE_MARK) return null
    const read = typeof message.type === 'string' && Object.hasOwn(READERS, message.type) ? READERS[message.type] : null
    return read ? read(message) : null
}

/** The message that hands a frame its document. */
export function appDocumentMessage(html: string): AppDocumentMessage {
    return { etherpkApp: APP_MESSAGE_MARK, type: 'document', html }
}
