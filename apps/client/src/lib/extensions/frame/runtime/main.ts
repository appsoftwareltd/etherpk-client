/**
 * The [[Frame Runtime]] (ADR 0236): the Client's own script in every extension frame, and the one
 * script the frame page's policy allows by name. It starts before any of the extension's code, tells
 * the Client the frame is ready, and is handed what to run, once. It then runs the extension's main
 * module from a `blob:` address, with a `context` built on messages (`frame-context.ts`), and in a
 * [[Surface Frame]] draws the one thing the frame is for on the frame's own `<body>`.
 *
 * Bundled into the frame page by `extension-frame-plugin.ts`. Nothing here trusts the extension, and
 * nothing here is a boundary either: the frame's missing origin and its policy are. This script is
 * what makes the API work inside them.
 */
import type { ExtensionModule } from '@appsoftwareltd/etherpk-extension-api'

import { FRAME_MESSAGE_MARK, type FrameInit, type FrameMessage, type PageMessage, isChord, marked } from '../frame-protocol'
import { COPY, createFrameContext } from './frame-context'
import { splitModuleReason } from './one-file'
import { type RuntimeBridgeEnd, createRuntimeBridge } from './runtime-bridge'
import { declaredSettingsSections, mountSurface, nothingSupplied, surfaceGrows } from './surface'

// A policy does not govern WebRTC, which reaches the network by itself. Taken away before any of the
// extension's code runs, as an app's document does (`app-document.ts`).
for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCSessionDescription', 'RTCIceCandidate']) {
    try {
        Object.defineProperty(window, name, { value: undefined, configurable: false, writable: false })
    } catch {
        // Not there to take away.
    }
}

const post = (message: FrameMessage): void => parent.postMessage(marked(message), '*')
const bridge: RuntimeBridgeEnd = createRuntimeBridge(post)
let started = false

/** What a Surface Frame draws with: the Client's tokens and theme on the root, then each stylesheet. */
function applyLook(init: FrameInit): void {
    const root = document.documentElement
    const setTokens = () => {
        for (const [name, value] of Object.entries(bridge.copy<Record<string, string>>(COPY.tokens) ?? {})) root.style.setProperty(name, value)
        const dark = bridge.copy<{ dark: boolean }>(COPY.theme)?.dark ?? false
        root.classList.toggle('dark', dark)
        root.style.colorScheme = dark ? 'dark' : 'light'
    }
    setTokens()
    bridge.onCopy(COPY.tokens, setTokens)
    bridge.onCopy(COPY.theme, setTokens)
    // The page's own type, which a View in the page inherits and a frame does not. A surface that
    // fills its frame is as tall as it. One as tall as its content tells the page its height.
    const look = bridge.copy<{ fontFamily: string; fontSize: string; lineHeight: string; color: string }>(COPY.look)
    const base = [
        `html,body{margin:0;${surfaceGrows(init.role) ? '' : 'height:100%;'}background:transparent}`,
        look ? `body{font-family:${look.fontFamily};font-size:${look.fontSize};line-height:${look.lineHeight};color:var(--gk-text,${look.color})}` : '',
    ].join('')
    for (const text of [base, ...init.styles]) {
        const style = document.createElement('style')
        style.textContent = text
        document.head.append(style)
    }
}



async function start(init: FrameInit): Promise<void> {
    bridge.setCopies(init.copies)
    if (init.role.kind !== 'extension') {
        applyLook(init)
        document.title = init.extension.displayName
    }
    const address = URL.createObjectURL(new Blob([init.code], { type: 'text/javascript' }))
    let module: Partial<ExtensionModule>
    try {
        module = (await import(/* @vite-ignore */ address)) as Partial<ExtensionModule>
    } catch (error) {
        // A module that imports another file of its release cannot start here, and the browser's
        // own message does not say why: the reason names the file it imports.
        const reason = splitModuleReason(init.extension.displayName, init.code)
        throw reason === null ? error : new Error(reason, { cause: error })
    } finally {
        URL.revokeObjectURL(address)
    }
    if (typeof module.activate !== 'function') throw new Error(`The main module of ${init.extension.displayName} does not export an activate function.`)
    const supplied = nothingSupplied()
    const context = createFrameContext(init, bridge, supplied)
    module.activate(context)
    if (init.role.kind === 'extension') {
        // The sections the module exports for Settings, which the page draws each in a frame of its own.
        const sections = declaredSettingsSections(module)
        if (sections.length > 0) await bridge.call('settingsSections.declare', sections)
        return
    }
    const unmount = mountSurface(init, bridge, supplied, module, context, {
        body: document.body,
        watchHeight(report) {
            const measure = () => report(Math.ceil(document.documentElement.getBoundingClientRect().height))
            new ResizeObserver(measure).observe(document.documentElement)
            measure()
        },
    })
    addEventListener('pagehide', unmount)
}

addEventListener('message', (event) => {
    // Only the page around the frame speaks to it. A frame inside it, which the policy refuses anyway, would not be heard.
    if (event.source !== parent) return
    const message = event.data as (PageMessage & { etherpkFrame?: unknown }) | null
    if (typeof message !== 'object' || message === null || message.etherpkFrame !== FRAME_MESSAGE_MARK) return
    if (message.type === 'init') {
        // Once: what runs in this frame is decided as it starts.
        if (started) return
        started = true
        start(message.init).then(
            () => post({ type: 'started' }),
            (error: unknown) => {
                console.error('[extension] could not start', error)
                post({ type: 'failed', message: error instanceof Error ? error.message : String(error) })
            },
        )
        return
    }
    if (started) bridge.receive(message)
})

// A chord the extension did not use is passed on, so the Client's own chords work with the keyboard
// in a frame. Read after every listener of the extension's has run, which is when it is known
// whether one of them used the key. Never a key that types: what is typed in a frame stays in it.
window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.isComposing) return
    const key = { key: event.key, code: event.code, alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey }
    if (!isChord(key)) return
    setTimeout(() => {
        if (!event.defaultPrevented) post({ type: 'key', ...key })
    }, 0)
})

// A link to another site cannot open from a frame with no origin: the sandbox lets no tab open and
// the frame go nowhere. The Client opens it in a new tab instead, where the address is at a host the
// manifest names. Read after the extension's own listeners, so a link one of them handled is left alone.
window.addEventListener('click', (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null
    const href = link?.getAttribute('href') ?? ''
    if (!/^https:\/\//i.test(href)) return
    event.preventDefault()
    bridge.call('layout.openLink', href).catch((error: unknown) => console.error('[extension] the link was not opened', error))
})

post({ type: 'ready' })
