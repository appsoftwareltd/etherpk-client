/**
 * One extension frame in the page (ADR 0236): the `<iframe>`, and what is heard from it.
 *
 * The frame's page sandboxes itself (`frame-policy.ts`), so in a browser the element carries no
 * `sandbox` attribute and the service worker answers for the page. That leaves one thing to check
 * here: a message is taken from the frame only when it arrives with no origin. A page in the frame
 * that speaks from an origin came without its policy, and code handed to it would run as the Client
 * does, so it is told nothing and the caller is told why.
 */
import { chordsFromFrames } from '#lib/surface/keybindings.js'

import { type FrameMessage, type PageMessage, fromFrame, isChord, marked, readFrameMessage } from './frame-protocol'
import { EXTENSION_FRAME_ALLOW, extensionFrameSandboxAttribute } from './frame-policy'

/** How long a frame's page may take to say it is ready. */
export const FRAME_READY_MS = 15_000
/** The most keys a frame may pass on in a second. A person does not press more. */
export const KEYS_A_SECOND_MAX = 30

/**
 * Whether a key a frame passed on is taken: a chord, from the frame that has the keyboard, in a
 * page somebody has just pressed a key or a button in. A frame nobody is typing in cannot press the
 * Client's chords, and no frame can type text into the page.
 */
export function takesKey(key: Extract<FrameMessage, { type: 'key' }>, state: { frameHasKeyboard: boolean; pagePressed: boolean; keysThisSecond: number }): boolean {
    return isChord(key) && state.frameHasKeyboard && state.pagePressed && state.keysThisSecond < KEYS_A_SECOND_MAX
}

/**
 * What a "ready" from a frame is, given the window the frame's page was in when it last said so.
 *
 * - `first`: the frame's page has loaded, and is handed the code.
 * - `moved`: the page moved the frame's element, which gives the element a new window that loads the
 *   address the page set. Nothing of the extension has run in it, so it may be handed the code again.
 * - `own`: from the window that was ready before. The extension said it itself, or sent its frame
 *   to another page, where the address is no longer the page's to know: not heard.
 */
export function readyKind(saidReadyIn: unknown, source: unknown): 'first' | 'moved' | 'own' {
    if (saidReadyIn === null) return 'first'
    return source === saidReadyIn ? 'own' : 'moved'
}

export interface FrameElementOptions {
    /** The frame page's address (`extensionFramePath`). */
    path: string
    /** What a screen reader calls the frame. */
    title: string
    /** Where the frame goes. A frame with nothing to draw goes in the page's body, out of sight. */
    into: HTMLElement | null
    /** What the frame draws, for whoever looks for it in the page: `view`, `fence` and so on. */
    surface?: string
    /** Which one: the View's kind, the fence's info word, the panel's or the section's id. */
    surfaceOf?: string
    /** Whether this is a Native App, whose shell answers for the frame's page. */
    nativeApp: boolean
    /** A checked message from the frame. */
    onMessage(message: FrameMessage): void
    /** The frame's page loaded again in a new window, after the page moved the frame's element ({@link readyKind}). */
    onLoadedAgain?(): void
    /** The frame cannot be used: its page did not load, or it loaded with an origin. */
    onUnusable(reason: 'not-ready' | 'has-origin', detail: string): void
    /**
     * What must be done before the frame's page is asked for. In a Native App the shell is handed a
     * directory extension's frame page first (ADR 0243). A failure here is the frame not being ready.
     */
    before?: Promise<void>
}

export interface FrameElement {
    element: HTMLIFrameElement
    post(message: PageMessage): void
    /** Take the frame out of the page and hear no more from it. */
    remove(): void
}

export function openFrameElement(options: FrameElementOptions): FrameElement {
    const element = document.createElement('iframe')
    const sandbox = extensionFrameSandboxAttribute({ nativeApp: options.nativeApp })
    if (sandbox !== null) element.setAttribute('sandbox', sandbox)
    element.setAttribute('allow', EXTENSION_FRAME_ALLOW)
    element.setAttribute('referrerpolicy', 'no-referrer')
    element.title = options.title
    if (options.into) {
        element.dataset.testid = 'extension-surface-frame'
        if (options.surface !== undefined) element.dataset.surface = options.surface
        if (options.surfaceOf !== undefined) element.dataset.surfaceOf = options.surfaceOf
        element.style.cssText = 'display:block;width:100%;height:100%;border:0;background:transparent'
    } else {
        // An Extension Frame draws nothing: no size, out of the Tab order and of a screen reader's way.
        element.dataset.testid = 'extension-frame'
        element.setAttribute('aria-hidden', 'true')
        element.tabIndex = -1
        element.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden'
    }

    let live = true
    let ready = false
    /** The window the frame's page was in when it last said it was ready. */
    let saidReadyIn: MessageEventSource | null = null
    /** When each key of the last second was passed on. */
    let keys: number[] = []

    /** Press a chord the frame passed on as if it were pressed on the frame's element, so the Client's own chords hear it. */
    const passKeyOn = (key: Extract<FrameMessage, { type: 'key' }>): void => {
        const now = Date.now()
        keys = keys.filter((at) => now - at < 1000)
        // A press in a frame counts as a press for the page around it, for a few seconds.
        const pagePressed = navigator.userActivation?.isActive ?? true
        if (!takesKey(key, { frameHasKeyboard: document.activeElement === element, pagePressed, keysThisSecond: keys.length })) return
        keys.push(now)
        const event = new KeyboardEvent('keydown', { key: key.key, code: key.code, altKey: key.alt, ctrlKey: key.ctrl, metaKey: key.meta, shiftKey: key.shift, bubbles: true, cancelable: true })
        chordsFromFrames.add(event)
        element.dispatchEvent(event)
    }
    const readyTimer = setTimeout(() => {
        if (live && !ready) options.onUnusable('not-ready', `The page at ${options.path} did not say it was ready.`)
    }, FRAME_READY_MS)

    /** The frame's page says it is ready: handed the code the first time, and again only in a new window ({@link readyKind}). */
    const saidReady = (source: MessageEventSource): void => {
        const kind = readyKind(saidReadyIn, source)
        if (kind === 'own') return
        saidReadyIn = source
        if (kind === 'moved') return options.onLoadedAgain?.()
        ready = true
        clearTimeout(readyTimer)
        options.onMessage({ type: 'ready' })
    }

    const onMessage = (event: MessageEvent): void => {
        if (!live || !event.source || event.source !== element.contentWindow) return
        if (!fromFrame(event.origin)) {
            // Before the frame is ready this is its own page, come without its sandbox. Afterwards it
            // is wherever the extension sent its frame, which is told nothing and heard no further.
            if (!ready) options.onUnusable('has-origin', `The page at ${options.path} loaded with the origin ${event.origin}, so without the sandbox of its Content-Security-Policy.`)
            return
        }
        const message = readFrameMessage(event.data)
        if (!message) return
        if (message.type === 'ready') return saidReady(event.source)
        if (message.type === 'key') return passKeyOn(message)
        options.onMessage(message)
    }
    window.addEventListener('message', onMessage)

    if (options.before) {
        options.before.then(
            () => {
                if (live) element.src = options.path
            },
            (error: unknown) => {
                if (live) options.onUnusable('not-ready', `The page at ${options.path} could not be prepared: ${error instanceof Error ? error.message : String(error)}`)
            },
        )
    } else {
        element.src = options.path
    }
    ;(options.into ?? document.body).append(element)

    return {
        element,
        // The frame has no origin, which no target origin can name. It is this page's own frame.
        post: (message) => element.contentWindow?.postMessage(marked(message), '*'),
        remove() {
            if (!live) return
            live = false
            clearTimeout(readyTimer)
            window.removeEventListener('message', onMessage)
            element.remove()
        },
    }
}

/** The names of the Client's `--gk-*` tokens, found once: in the root's computed style, and in the page's own stylesheets. */
let tokenNames: Set<string> | undefined

function findTokenNames(): Set<string> {
    const names = new Set<string>()
    for (const name of getComputedStyle(document.documentElement)) if (name.startsWith('--gk-')) names.add(name)
    // A browser that does not list custom properties in a computed style: read them off the rules.
    if (names.size === 0) {
        const walk = (rules: CSSRuleList) => {
            for (const rule of rules) {
                if (rule instanceof CSSStyleRule) {
                    for (const name of rule.style) if (name.startsWith('--gk-')) names.add(name)
                } else if ('cssRules' in rule) walk((rule as CSSGroupingRule).cssRules)
            }
        }
        for (const sheet of document.styleSheets) {
            try {
                walk(sheet.cssRules)
            } catch {
                // A stylesheet of another origin cannot be read, and holds none of the Client's tokens.
            }
        }
    }
    return names
}

/** The Client's `--gk-*` tokens as the page has them now: what a Surface Frame is handed to draw with. */
export function clientTokens(): Record<string, string> {
    tokenNames ??= findTokenNames()
    const style = getComputedStyle(document.documentElement)
    const tokens: Record<string, string> = {}
    for (const name of tokenNames) tokens[name] = style.getPropertyValue(name).trim()
    return tokens
}

/** The page's own type and text colour: what a View in the page inherits, and a Surface Frame is handed. */
export function clientLook(): { fontFamily: string; fontSize: string; lineHeight: string; color: string } {
    const style = getComputedStyle(document.body)
    return { fontFamily: style.fontFamily, fontSize: style.fontSize, lineHeight: lineHeightRatio(style.lineHeight, style.fontSize), color: style.color }
}

/**
 * A line height as a number of the font's size, where a browser reports it in pixels. Text in the
 * page inherits the page's line height as that number, so smaller text has closer lines. A frame
 * handed the pixels would space every size of text alike.
 */
export function lineHeightRatio(lineHeight: string, fontSize: string): string {
    const line = Number.parseFloat(lineHeight)
    const size = Number.parseFloat(fontSize)
    if (!lineHeight.endsWith('px') || !fontSize.endsWith('px') || !(line > 0) || !(size > 0)) return lineHeight
    return String(Math.round((line / size) * 1000) / 1000)
}
