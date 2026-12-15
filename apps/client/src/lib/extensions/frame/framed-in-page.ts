/**
 * A framed extension's module with real frames in the page (ADR 0236): what the host runs outside a
 * test. Loaded when the first framed extension starts.
 */
import type { ExtensionModule } from '@appsoftwareltd/etherpk-extension-api'
import controlsCss from '@appsoftwareltd/etherpk-extension-api/controls.css?raw'

import { isNativeApp, nativeBridge } from '#lib/native/bridge.js'

import { appReleaseFiles } from '../app-release-files'

import type { ClientServices } from '../services'
import { clientLook, clientTokens, openFrameElement } from './frame-element'
import { type FramedEntry, type FramedReport, framedModule } from './framed-extension'
import { provideFramePage } from './native-frame-pages'

/** The text at an address of the Client's own origin, through the service worker. */
async function fetchText(url: string): Promise<string> {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${url} answered ${response.status}.`)
    return response.text()
}

/** Why a surface has no frame, in the frame's place, with Try again. Returns the way to take it away. */
function showProblem(into: HTMLElement, message: string, retry: () => void): () => void {
    const panel = document.createElement('div')
    panel.className = 'flex h-full flex-col items-center justify-center gap-3 p-6 text-center'
    panel.dataset.testid = 'extension-surface-problem'
    const said = document.createElement('p')
    said.className = 'gk-error'
    said.setAttribute('role', 'alert')
    said.textContent = message
    const again = document.createElement('button')
    again.type = 'button'
    again.className = 'gk-button'
    again.textContent = 'Try again'
    again.dataset.testid = 'extension-surface-try-again'
    again.addEventListener('click', retry)
    panel.append(said, again)
    into.append(panel)
    return () => panel.remove()
}

/**
 * Put a video player above a fence's frame, in the fence's own place. The place becomes a column:
 * the player at its height, then the widget's frame in what is left. The player takes the
 * keyboard, as it does when the person presses play on a card in the page.
 */
function showPlayer(into: HTMLElement, player: { attributes: Record<string, string>; height: number; maxWidth?: number }): { resize(height: number, maxWidth?: number): void; hide(): void } {
    const frame = document.createElement('iframe')
    for (const [name, value] of Object.entries(player.attributes)) frame.setAttribute(name, value)
    frame.dataset.testid = 'extension-fence-player'
    const resize = (height: number, maxWidth?: number) => {
        // Rounded as the Client's own cards are, so a player sits in a document as a picture does.
        frame.style.cssText = `display:block;flex:none;width:100%;height:${height}px;border:0;border-radius:0.5rem${maxWidth === undefined ? '' : `;max-width:${maxWidth}px`}`
    }
    resize(player.height, player.maxWidth)
    const widget = into.querySelector<HTMLElement>(':scope > iframe[data-testid="extension-surface-frame"]')
    const before = { display: into.style.display, direction: into.style.flexDirection, widget: widget?.style.cssText }
    into.style.display = 'flex'
    into.style.flexDirection = 'column'
    if (widget) {
        widget.style.flex = '1 1 0'
        widget.style.height = 'auto'
        widget.style.minHeight = '0'
    }
    into.prepend(frame)
    frame.focus()
    return {
        resize,
        hide() {
            frame.remove()
            into.style.display = before.display
            into.style.flexDirection = before.direction
            if (widget && before.widget !== undefined) widget.style.cssText = before.widget
        },
    }
}

/**
 * Keep the keyboard inside a window whose content is a frame. The window's own trap hears no key
 * pressed inside the frame, so Tab past the frame's last control would go on to the page behind the
 * window. A stop after the frame catches it and hands the keyboard to the window's first control.
 * Reached the other way, from that control going backwards round the trap, it hands the keyboard
 * to the frame.
 */
function keepKeyboardIn(host: HTMLElement): () => void {
    const stop = document.createElement('span')
    stop.tabIndex = 0
    stop.dataset.testid = 'extension-window-keyboard-stop'
    stop.addEventListener('focus', (event) => {
        const frame = host.querySelector<HTMLElement>(':scope > iframe')
        const shown = host.closest<HTMLElement>('[role="dialog"]')
        const first = shown?.querySelector<HTMLElement>('button, [href], input, select, textarea')
        const from = event.relatedTarget
        // From a control of the window itself: the trap came round backwards, and the frame is next.
        if (from instanceof Node && shown?.contains(from) && from !== frame) frame?.focus()
        else (first ?? frame)?.focus()
    })
    host.append(stop)
    return () => stop.remove()
}

/** The most messages a development Client keeps, so a long session keeps no more than it can hold. */
const KEPT_MESSAGES_MAX = 5000

/**
 * In a development Client only: every message the page posts to an extension's frame is kept as
 * text in `window.__etherpkFrameMessages`, for the spec that checks nothing of a Protected
 * Document's text is in one (`tests-client/extension-frames-canary.test.ts`). Everything an
 * extension in frames is told crosses this one place.
 */
const openFrame: typeof openFrameElement = import.meta.env.DEV
    ? (options) => {
          const frame = openFrameElement(options)
          const kept = ((window as unknown as { __etherpkFrameMessages?: string[] }).__etherpkFrameMessages ??= [])
          return {
              ...frame,
              post(message) {
                  if (kept.length < KEPT_MESSAGES_MAX) {
                      try {
                          kept.push(JSON.stringify(message))
                      } catch {
                          // A value that is not JSON, such as bytes held in a cycle: nothing a spec reads.
                      }
                  }
                  frame.post(message)
              },
          }
      }
    : openFrameElement

/**
 * In a Native App, what a directory release's frames need besides the app's own (ADR 0243): its files,
 * from the device or the Release Store, and its frame page handed to the shell before a frame asks for
 * it. A Built-in Extension's are files of the Installed Build, so it needs neither. Null in a browser.
 */
function inAppRelease(entry: FramedEntry): { fetchText(url: string): Promise<string>; prepared(): Promise<void> } | null {
    const bridge = nativeBridge()
    const files = appReleaseFiles()
    if (!bridge || !files || entry.installed === undefined) return null
    let ready: Promise<void> | undefined
    return {
        fetchText: (url) => files.text(url),
        // Handed once for every frame of this start, and again after a failure, for Try again.
        prepared: () =>
            (ready ??= provideFramePage(bridge, entry, location.origin).catch((error: unknown) => {
                ready = undefined
                throw error
            })),
    }
}

export function framedInPage(entry: FramedEntry, client: ClientServices, report: FramedReport): ExtensionModule {
    const app = inAppRelease(entry)
    return framedModule(
        entry,
        {
            client,
            fetchText: app ? app.fetchText : fetchText,
            openFrame: app ? (options) => openFrame({ ...options, before: app.prepared() }) : openFrame,
            controlsCss,
            tokens: clientTokens,
            look: clientLook,
            onResize(listener) {
                window.addEventListener('resize', listener)
                return () => window.removeEventListener('resize', listener)
            },
            afterPaint: (run) => requestAnimationFrame(() => requestAnimationFrame(run)),
            nativeApp: isNativeApp(),
            showProblem,
            showPlayer,
            // Nothing of the page goes with the tab: no opener, and no referrer naming the graph.
            clientOrigin: location.origin,
            openTab: (href) => void window.open(href, '_blank', 'noopener,noreferrer'),
            // A press in a frame counts as a press for the page that holds it.
            pressed: () => navigator.userActivation?.isActive === true,
            copyText: (text) => navigator.clipboard.writeText(text),
            keepKeyboardIn,
        },
        report,
    )
}
