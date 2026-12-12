/**
 * An App Block in the editor (ADR 0219, ADR 0220): the widget drawn over an `app` fence while the caret
 * is outside it. It is the Client's own block, not an extension's, because it holds the one rule that
 * lets code from a graph run at all: only inside an App Frame (app-frame-policy.ts).
 *
 * The widget draws a border and a bar that are the Client's, and under the bar either the app's frame
 * or the reason there is none, with what to press:
 *
 * - **Run**, in a graph with other members until this text has been run on this device, and after an
 *   app was starting when the page last stopped (app-run-memory.ts).
 * - **Keep a copy**, for an import that names an `https` address. A library is fetched once, by this
 *   press, and kept as an asset of the graph. It is never fetched when a document opens.
 *
 * Everything the frame says is checked (app-frame-protocol.ts) and shown as text. The frame is handed
 * the app's own text, its kept imports and a few colours, and nothing of the graph.
 */
import type { AssetStore } from '#lib/storage/fs/asset-store.js'

import { APP_HEIGHT_DEFAULT, APP_IMPORT_MAX_BYTES, type AppImport, type AppSource, readAppSource } from '../../app/app-block'
import { APP_COLOURS_DARK, APP_COLOURS_LIGHT, type AppColours, buildAppDocument } from '../../app/app-document'
import { APP_FRAME_ALLOW, APP_FRAME_PATH, appFrameSandboxAttribute } from '../../app/app-frame-policy'
import { appDocumentMessage, fromAppFrame, readAppFrameMessage } from '../../app/app-frame-protocol'
import { AppImportError, checkImportFile, importFileName, importTooLarge, readAppModules } from '../../app/app-imports'
import type { InteractiveFence, InteractiveFenceContext, InteractiveFenceInfo, InteractiveFenceView } from '../augmentations/interactive-fence-contract'
import { APP_SETTLE_MS, type AppRunMemory, appFingerprint } from './app-run-memory'
import type { GraphSharing } from './app-sharing'
import { type AppStart, appStartFromSource, appStartFromStanding, importAddressEdits } from './app-start'
import './app-block.css'

export interface AppFenceDeps {
    /** The open graph's assets, where an app's kept imports are, or null with no graph open. */
    assets(): Pick<AssetStore, 'readBytes' | 'save'> | null
    /** Whether the graph has other members (app-sharing.ts). */
    shared: GraphSharing
    /** What this device remembers of the graph's apps (app-run-memory.ts). */
    memory(): AppRunMemory
    /** Whether this is a Native App, whose shell answers for the frame's page. In a browser the service worker does. */
    nativeApp?(): boolean
    /** Fetch a library to keep. The browser's `fetch`, unless a test hands in another. */
    fetchImport?(address: string, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>>
}

/** The bar's height and the block's two borders, which the frame's height sits under. */
export const APP_BAR_HEIGHT = 44
const APP_BLOCK_BORDER = 2

/** How long after the last change to an app's text it starts again, so typing in a second pane does not restart it at each key. */
const RESTART_MS = 400
/** How long the frame's page may take to say it is ready. */
const FRAME_READY_MS = 15_000
/** Said in place of an app whose frame's page came without its sandbox. */
const FRAME_NOT_SANDBOXED =
    'This app was not started. The frame an app runs in loaded without the limits that keep the app away from your notes. Reload the page. If the app still does not start, tell the person who runs this EtherPK.'
/** The least time between two changes of a frame's height, and how many changes a frame may make in a while before it stops following. */
const HEIGHT_EVERY_MS = 150
const HEIGHT_CHANGES_MAX = 8
const HEIGHT_WINDOW_MS = 10_000
/** The least time between two errors of an app shown in the bar. */
const ERROR_EVERY_MS = 1000

/** The heights apps have reported, by where each is drawn, so a redrawn widget reserves what its app last took. */
const reported = new Map<string, number>()
const heightKey = (info: InteractiveFenceInfo): string => info.instance ?? `${info.document ?? ''}\n${info.ordinal}`
function rememberHeight(key: string, height: number): void {
    reported.delete(key)
    if (reported.size >= 200) reported.delete(reported.keys().next().value as string)
    reported.set(key, height)
}

/** The last few blocks read, since a widget's height is asked for at each redraw. */
const read = new Map<string, AppSource>()
function sourceOf(text: string): AppSource {
    let source = read.get(text)
    if (!source) {
        source = readAppSource(text)
        if (read.size >= 32) read.delete(read.keys().next().value as string)
        read.set(text, source)
    }
    return source
}

function hostOf(address: string): string {
    try {
        return new URL(address).host
    } catch {
        return address
    }
}

/** A response's body, read a piece at a time and given up once it is past what an import may be. */
async function readWithin(response: Response, host: string): Promise<Uint8Array<ArrayBuffer>> {
    const reader = response.body?.getReader()
    if (!reader) return new Uint8Array(await response.arrayBuffer())
    const pieces: Uint8Array[] = []
    let size = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > APP_IMPORT_MAX_BYTES) {
            void reader.cancel()
            throw new AppImportError(importTooLarge(host))
        }
        pieces.push(value)
    }
    const whole = new Uint8Array(size)
    let at = 0
    for (const piece of pieces) {
        whole.set(piece, at)
        at += piece.byteLength
    }
    return whole
}

/** How long a library's host may take to send the whole file. */
const FETCH_MS = 30_000

/**
 * Fetch a library with the browser, saying nothing of who asks: no cookies and no referrer. The body
 * is read a piece at a time, so a file past what an import may be is given up at that size and never
 * held whole. `signal` gives the fetch up: the block changed, or the widget went.
 */
async function fetchImportFile(address: string, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
    const host = hostOf(address)
    const unanswered = new AppImportError(`${host} did not answer, or does not let a page fetch this file. Check the connection and the address.`)
    const timer = new AbortController()
    const tooSlow = setTimeout(() => timer.abort(), FETCH_MS)
    const giveUp = () => timer.abort()
    signal.addEventListener('abort', giveUp)
    try {
        const response = await fetch(address, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: timer.signal })
        if (response.status === 404) throw new AppImportError(`${host} has no file at that address. Check the name and the version.`)
        if (!response.ok) throw new AppImportError(`${host} refused to send the file. Try again later, or use another address.`)
        return await readWithin(response, host)
    } catch (error) {
        if (error instanceof AppImportError) throw error
        throw unanswered
    } finally {
        clearTimeout(tooSlow)
        signal.removeEventListener('abort', giveUp)
    }
}

/** The colours of the page around the block, read from the Client's tokens where the block stands. */
function coloursAround(element: HTMLElement, dark: boolean): AppColours {
    const fallback = dark ? APP_COLOURS_DARK : APP_COLOURS_LIGHT
    if (typeof getComputedStyle !== 'function') return fallback
    const style = getComputedStyle(element)
    const token = (name: string, otherwise: string) => style.getPropertyValue(name).trim() || otherwise
    return {
        background: token('--gk-surface-0', fallback.background),
        text: token('--gk-text-default', fallback.text),
        muted: token('--gk-text-muted', fallback.muted),
        border: token('--gk-border-strong', fallback.border),
        accent: token('--gk-accent', fallback.accent),
    }
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] {
    const made = document.createElement(tag)
    made.className = className
    if (text !== '') made.textContent = text
    return made
}

function button(label: string, testId: string, className = 'gk-button gk-button--small'): HTMLButtonElement {
    const made = element('button', className, label)
    made.type = 'button'
    made.setAttribute('data-testid', testId)
    return made
}

const RUN_REASONS: Record<Extract<AppStart, { kind: 'ask' }>['reason'], string> = {
    shared: 'Another member of this graph may have written this app. The app runs in a frame that cannot read your notes or use the network.',
    unknown: 'EtherPK cannot tell just now whether this graph has other members, so this app waits for you. The app runs in a frame that cannot read your notes or use the network.',
    stalled: 'This app was starting when EtherPK last stopped, so the app has not been started again. If the app stopped the page, edit its code before you run the app.',
}

/** What the bar says of an app whose frame has stopped following its content. */
const HEIGHT_HELD = 'This app keeps changing its height, so its frame has stopped following.'

class AppBlockView implements InteractiveFenceView {
    private context: InteractiveFenceContext
    private text: string
    /** Counts each start and each change of the block, so an answer or a press that belongs to an earlier text is dropped. */
    private generation = 0
    private frame: HTMLIFrameElement | null = null
    /** The document the frame is handed when its page says it is ready, once. */
    private handover: string | null = null
    private fingerprint: string | null = null
    /** An app allowed to run that waits for its editor to be on screen. */
    private waiting: AppSource | null = null
    /** A fetch for Keep a copy, given up when the block changes or the widget goes. */
    private keeping: AbortController | null = null
    private restartTimer: ReturnType<typeof setTimeout> | undefined
    private readyTimer: ReturnType<typeof setTimeout> | undefined
    private settleTimer: ReturnType<typeof setTimeout> | undefined
    private heightTimer: ReturnType<typeof setTimeout> | undefined
    /** When the frame's height last changed, so an app cannot keep the document moving. */
    private heightChanges: number[] = []
    private heightHeld = false
    private lastErrorAt = 0

    private readonly root = element('div', 'gk-app-block')
    private readonly title = element('span', 'gk-app-block-title')
    private readonly status = element('span', 'gk-app-block-status')
    private readonly again = button('Run again', 'app-run-again')
    private readonly edit = button('Edit code', 'app-edit-code')
    private readonly body = element('div', 'gk-app-block-body')

    constructor(
        host: HTMLElement,
        context: InteractiveFenceContext,
        private readonly deps: AppFenceDeps,
    ) {
        this.context = context
        this.text = context.body.join('\n')
        this.root.setAttribute('data-testid', 'app-block')
        const bar = element('div', 'gk-app-block-bar')
        this.status.setAttribute('role', 'status')
        this.status.setAttribute('data-testid', 'app-status')
        this.again.hidden = true
        this.again.addEventListener('click', () => void this.begin())
        this.edit.addEventListener('click', () => this.context.editAsText())
        bar.append(element('span', 'gk-app-block-kind', 'App'), this.title, this.status, this.again, this.edit)
        this.root.append(bar, this.body)
        host.append(this.root)
        window.addEventListener('message', this.onMessage)
        window.addEventListener('pagehide', this.settle)
        void this.begin()
    }

    update(next: InteractiveFenceContext): void {
        const text = next.body.join('\n')
        const previous = this.context
        this.context = next
        if (text !== this.text) {
            // The app on screen, or the Run that stands for it, is the old text's: it goes at once, so
            // nothing pressed in the next moment can start text the person has not been shown.
            this.text = text
            this.generation += 1
            this.clear()
            this.restartSoon(RESTART_MS)
        } else if (next.dark !== previous.dark && this.frame) {
            // An app is told its colours when it starts, so it starts again in the other theme.
            this.restartSoon(0)
        } else if (next.writable !== previous.writable && !this.frame) {
            // What stands in place of the app may offer a change to the document.
            this.restartSoon(0)
        } else if (this.waiting && next.onScreen) {
            void this.run(this.generation, this.waiting)
        }
    }

    destroy(): void {
        this.generation += 1
        this.clear()
        window.removeEventListener('message', this.onMessage)
        window.removeEventListener('pagehide', this.settle)
        this.root.remove()
    }

    private restartSoon(delay: number): void {
        clearTimeout(this.restartTimer)
        this.restartTimer = setTimeout(() => void this.begin(), delay)
    }

    /** The page is still answering, so no app stopped it: take this page's mark of a starting app away. */
    private readonly settle = (): void => {
        clearTimeout(this.settleTimer)
        if (this.fingerprint !== null) this.deps.memory().settled(this.fingerprint)
    }

    /**
     * Take the frame and whatever stood in its place away, ready for the next start. A press on a
     * button that goes with them leaves the keyboard on Edit code, which stays, so the editor's keys
     * (Mod+Z after Keep a copy) still reach it.
     */
    private clear(): void {
        const held = document.activeElement
        const focusGoes = held !== null && held !== this.edit && this.root.contains(held)
        clearTimeout(this.restartTimer)
        clearTimeout(this.readyTimer)
        clearTimeout(this.heightTimer)
        this.keeping?.abort()
        this.keeping = null
        if (this.frame) this.settle()
        this.frame = null
        this.handover = null
        this.waiting = null
        this.heightChanges = []
        this.heightHeld = false
        this.again.hidden = true
        this.say('')
        this.body.replaceChildren()
        if (focusGoes) this.edit.focus({ preventScroll: true })
    }

    private say(text: string, failed = false): void {
        if (this.status.textContent === text) return
        this.status.textContent = text
        this.status.className = failed ? 'gk-app-block-status gk-error' : 'gk-app-block-status'
    }

    /** Read the block and start its app, or show why it does not start. */
    private async begin(): Promise<void> {
        const generation = ++this.generation
        this.clear()
        const text = this.text
        const source = sourceOf(text)
        this.title.textContent = source.title
        const written = appStartFromSource(source)
        if (written?.kind === 'problem') return this.showProblem(written.problem)
        if (written?.kind === 'keep') return this.showKeep(written.imports, generation)

        const [fingerprint, shared] = await Promise.all([appFingerprint(text), this.deps.shared().catch(() => null)])
        if (generation !== this.generation) return
        this.fingerprint = fingerprint
        const memory = this.deps.memory()
        const start = appStartFromStanding({ fingerprint, shared, stalled: fingerprint !== null && memory.stalled(fingerprint), approved: fingerprint !== null && memory.approved(fingerprint) })
        if (start.kind === 'ask') return this.showRun(start.reason, generation, source)
        await this.run(generation, source)
    }

    private async run(generation: number, source: AppSource): Promise<void> {
        if (generation !== this.generation) return
        // An editor behind another tab starts nothing. It starts when it is shown (`update`).
        if (!this.context.onScreen) {
            this.waiting = source
            return
        }
        this.waiting = null
        const assets = this.deps.assets()
        const { modules, missing } = await readAppModules(source, (reference) => (assets ? assets.readBytes(reference) : Promise.resolve(null)))
        if (generation !== this.generation) return
        if (missing.length > 0) return this.showProblem(`This app imports "${missing[0].specifier}" from ${missing[0].name}, which could not be read. ${missing[0].reason}`, true)

        this.handover = buildAppDocument(source, { modules, theme: this.context.dark ? 'dark' : 'light', colours: coloursAround(this.root, this.context.dark) })
        if (this.fingerprint !== null) this.deps.memory().starting(this.fingerprint)
        const frame = element('iframe', 'gk-app-frame')
        // No attribute in a browser, so the service worker answers for the page and the app starts
        // with no network. The page's own response sandboxes it, and `onMessage` checks that it did.
        const sandbox = appFrameSandboxAttribute({ nativeApp: this.deps.nativeApp?.() ?? false })
        if (sandbox !== null) frame.setAttribute('sandbox', sandbox)
        frame.setAttribute('allow', APP_FRAME_ALLOW)
        frame.setAttribute('referrerpolicy', 'no-referrer')
        frame.setAttribute('data-testid', 'app-frame')
        frame.title = `App: ${source.title}`
        frame.src = APP_FRAME_PATH
        this.frame = frame
        this.body.replaceChildren(frame)
        this.readyTimer = setTimeout(() => {
            if (generation === this.generation) this.showProblem('The frame this app runs in did not load. Check the connection.', true)
        }, FRAME_READY_MS)
    }

    private readonly onMessage = (event: MessageEvent): void => {
        if (!this.frame || !event.source || event.source !== this.frame.contentWindow) return
        if (!fromAppFrame(event.origin)) {
            // Before the hand-over this is the frame's own page, come without its sandbox. Afterwards
            // it is wherever the app sent its frame, which is told nothing and heard no further.
            if (this.handover !== null) this.refuseFrame(event.origin)
            return
        }
        const message = readAppFrameMessage(event.data)
        if (!message) return
        if (message.type === 'ready') this.handOver(this.frame)
        else if (message.type === 'started') this.appStarted()
        else if (message.type === 'height') this.takeHeight(message.height)
        else this.sayError(message.message)
    }

    /** Hand the frame its document, once. A second "ready" is the app's own, and gets nothing. */
    private handOver(frame: HTMLIFrameElement): void {
        if (this.handover === null) return
        clearTimeout(this.readyTimer)
        // The frame has no origin, which no target origin can name. It is this page's own frame.
        frame.contentWindow?.postMessage(appDocumentMessage(this.handover), '*')
        this.handover = null
    }

    /**
     * The page in the frame has an origin, so its response did not sandbox it: a server between the
     * Client and the person changed its headers. An app handed to it would run as the Client does, so
     * the frame goes and nothing is handed over.
     */
    private refuseFrame(origin: string): void {
        console.error(`[app] The page at ${APP_FRAME_PATH} loaded with the origin ${origin}, so without the sandbox of its Content-Security-Policy. No app was handed to that page.`)
        // The frame did not stop the page, so its mark goes with it.
        this.showProblem(FRAME_NOT_SANDBOXED, true)
    }

    private appStarted(): void {
        this.again.hidden = false
        clearTimeout(this.settleTimer)
        this.settleTimer = setTimeout(this.settle, APP_SETTLE_MS)
    }

    /** An app's own words, as text, and seldom enough that a screen reader is not kept reading. */
    private sayError(message: string): void {
        if (this.heightHeld || Date.now() - this.lastErrorAt < ERROR_EVERY_MS) return
        this.lastErrorAt = Date.now()
        this.say(`Error: ${message}`, true)
    }

    /**
     * Follow the app's content, where it asked for no height of its own. A frame that has changed
     * height {@link HEIGHT_CHANGES_MAX} times in {@link HEIGHT_WINDOW_MS} stays as it is until the app
     * starts again: an app must not be able to keep the lines below it moving, and one whose content
     * is as tall as its frame would otherwise grow at each report.
     */
    private takeHeight(height: number): void {
        if (this.heightHeld || sourceOf(this.text).height !== null) return
        const apply = () => {
            const key = heightKey(this.context)
            if (reported.get(key) === height) return
            const now = Date.now()
            this.heightChanges = [...this.heightChanges.filter((at) => now - at < HEIGHT_WINDOW_MS), now]
            if (this.heightChanges.length > HEIGHT_CHANGES_MAX) {
                this.heightHeld = true
                this.say(HEIGHT_HELD)
                return
            }
            rememberHeight(key, height)
            this.context.resized()
        }
        clearTimeout(this.heightTimer)
        const last = this.heightChanges.at(-1) ?? 0
        const wait = HEIGHT_EVERY_MS - (Date.now() - last)
        if (wait <= 0) apply()
        else this.heightTimer = setTimeout(apply, wait)
    }

    private panel(lines: readonly string[], actions: readonly HTMLElement[], failed = false): HTMLElement {
        const panel = element('div', 'gk-app-block-panel')
        panel.setAttribute('data-testid', 'app-panel')
        lines.forEach((line, n) => {
            const said = element('p', failed && n === 0 ? 'gk-error' : '', line)
            if (failed && n === 0) said.setAttribute('role', 'alert')
            panel.append(said)
        })
        if (actions.length > 0) {
            const row = element('div', 'gk-app-block-panel-actions')
            row.append(...actions)
            panel.append(row)
        }
        this.body.replaceChildren(panel)
        return panel
    }

    private showProblem(problem: string, retry = false): void {
        this.clear()
        const again = button('Try again', 'app-try-again', 'gk-button')
        again.addEventListener('click', () => void this.begin())
        this.panel([problem], retry ? [again] : [], true)
    }

    /** Run stands for the text `begin` read: a press after the block changed belongs to no app and does nothing. */
    private showRun(reason: Extract<AppStart, { kind: 'ask' }>['reason'], generation: number, source: AppSource): void {
        const run = button('Run', 'app-run', 'gk-button gk-button--primary')
        run.addEventListener('click', () => {
            if (generation !== this.generation) return
            if (this.fingerprint !== null) {
                const memory = this.deps.memory()
                memory.approve(this.fingerprint)
                memory.settled(this.fingerprint, true)
            }
            // The keyboard stays in the block, on a button that does not go with the panel.
            this.edit.focus({ preventScroll: true })
            this.body.replaceChildren()
            void this.run(generation, source)
        })
        this.panel([RUN_REASONS[reason]], [run]).setAttribute('data-app-waits', reason)
    }

    private showKeep(entries: readonly Extract<AppImport, { kind: 'remote' }>[], generation: number): void {
        const hosts = [...new Set(entries.map((entry) => hostOf(entry.address)))].join(' and ')
        const names = entries.map((entry) => `"${entry.specifier}"`).join(', ')
        const lines = [
            `This app imports ${names} from ${hosts}, and the graph has no copy.`,
            'An app runs only with libraries kept in the graph, so nothing is fetched when a document opens.',
        ]
        if (!this.context.writable || !this.deps.assets()) {
            this.panel([...lines, 'This document cannot be changed here, so a copy cannot be kept.'], [])
            return
        }
        const keep = button('Keep a copy', 'app-keep-copy', 'gk-button gk-button--primary')
        const panel = this.panel([...lines, `Keep a copy fetches ${entries.length === 1 ? 'the file' : 'the files'} from ${hosts} once.`], [keep])
        const outcome = panel.appendChild(element('p', 'gk-error'))
        outcome.setAttribute('role', 'alert')
        keep.addEventListener('click', () => {
            // Guarded here and not only by the button's state: a second press must not fetch twice.
            if (this.keeping || generation !== this.generation) return
            const keeping = new AbortController()
            this.keeping = keeping
            keep.textContent = 'Fetching…'
            keep.setAttribute('aria-busy', 'true')
            outcome.textContent = ''
            void this.keepCopies(entries, keeping.signal)
                .catch((error: unknown) => {
                    // Given up because the block changed: the panel this would be said in has gone.
                    if (keeping.signal.aborted) return
                    outcome.textContent = error instanceof AppImportError ? error.message : 'The copy could not be kept. Try again.'
                    keep.textContent = 'Keep a copy'
                    keep.removeAttribute('aria-busy')
                })
                .finally(() => {
                    if (this.keeping === keeping) this.keeping = null
                })
        })
    }

    /**
     * Fetch each import, keep it as an asset, and point the import map at the copies, as one change.
     * The block's text then differs, so the widget is told (`update`) and the app starts.
     */
    private async keepCopies(entries: readonly Extract<AppImport, { kind: 'remote' }>[], signal: AbortSignal): Promise<void> {
        const assets = this.deps.assets()
        if (!assets) throw new AppImportError('No graph is open to keep the copy in.')
        const body = [...this.context.body]
        const changed = new AppImportError('The app’s imports changed while the copy was fetched. Try again.')
        const kept: { entry: AppImport; reference: string }[] = []
        for (const entry of entries) {
            const bytes = await (this.deps.fetchImport ?? fetchImportFile)(entry.address, signal)
            checkImportFile(bytes, hostOf(entry.address))
            // Nothing is saved for an import the block no longer holds.
            if (signal.aborted || importAddressEdits(body, [...kept, { entry, reference: '../assets/kept.js' }]) === null) throw changed
            const saved = await assets.save({ name: importFileName(entry), bytes, type: 'text/javascript' })
            kept.push({ entry, reference: saved.ref })
        }
        const edits = importAddressEdits(body, kept)
        if (signal.aborted || edits === null) throw changed
        if (edits.length > 0 && !this.context.edit(edits)) {
            throw new AppImportError('The copy is kept, but the document could not be changed. Press Keep a copy again to use the copy.')
        }
    }
}

/** The App Block's registration: how tall it is, and its widget. */
export function createAppFence(deps: AppFenceDeps): InteractiveFence {
    return {
        title: 'App',
        height(info) {
            const source = sourceOf(info.body.join('\n'))
            return (source.height ?? reported.get(heightKey(info)) ?? APP_HEIGHT_DEFAULT) + APP_BAR_HEIGHT + APP_BLOCK_BORDER
        },
        mount(host, context) {
            return new AppBlockView(host, context, deps)
        },
    }
}
