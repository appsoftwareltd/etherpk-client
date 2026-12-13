/**
 * Stand-ins for the tests of extensions in frames: frames that are not in a page. Each "frame" runs
 * the real Frame Runtime's bridge and context in this process, and everything it says crosses as a
 * frame's messages do: copied, and read by the Client's checks. So a test drives the page's end and
 * the frame's end together, in Node. Imported by tests only.
 */
import type { ExtensionContext, ExtensionModule } from '@appsoftwareltd/etherpk-extension-api'

import type { FrameElement, FrameElementOptions } from './frame-element'
import { type FrameInit, type FrameMessage, type PageMessage, marked, readFrameMessage } from './frame-protocol'
import type { FramedDeps } from './framed-extension'
import { createFrameContext } from './runtime/frame-context'
import { type RuntimeBridgeEnd, createRuntimeBridge } from './runtime/runtime-bridge'
import { declaredSettingsSections, mountSurface, nothingSupplied } from './runtime/surface'
import { fakeClientServices } from '../testing'

/** One stand-in frame: what it was opened for, and what runs in it. */
export interface LoopFrame {
    options: FrameElementOptions
    /** Set once the frame has been handed its code. */
    init?: FrameInit
    /** The context the extension's code got in this frame. */
    context?: ExtensionContext
    /** The element the surface was mounted on, when the frame draws one. */
    body?: HTMLElement
    /** Takes the surface down. */
    unmount?: () => void
    /** Says how tall the surface's content is, as the frame's own measuring would: set for a surface that grows. */
    reportHeight?: (height: number) => void
    runtime: RuntimeBridgeEnd
    removed: boolean
    /** Say something to the page as this frame, by hand: what a hostile extension can do. */
    say(message: FrameMessage | Record<string, unknown>): void
    /** Load the frame's page again in a new window, as a browser does when the page moves a frame's element: what it drew is gone. */
    loadAgain(): void
    /** What the page posted to this frame. */
    posted: PageMessage[]
}

export interface LoopFrames {
    deps: FramedDeps
    frames: LoopFrame[]
    /** The text each address answers with. An address not here fails to fetch. */
    files: Map<string, string>
    /** Let every message in flight arrive. */
    settle(): Promise<void>
    /** The frame with this role that is still in the page. */
    frame(kind: FrameInit['role']['kind']): LoopFrame
    problems: { message: string; retry(): void }[]
    /** The video players the Client is showing, each above the frame of the fence that asked. */
    players: { into: HTMLElement; attributes: Record<string, string>; height: number; maxWidth?: number }[]
    /** The element each frame stands in the page as. */
    elements: Map<LoopFrame, HTMLIFrameElement>
}

/**
 * Frames that run `module` as the extension's code. `deps.fetchText` answers from `files`, and a
 * frame is handed whatever text the Client fetched, which this never evaluates: `module` stands for it.
 */
export function loopFrames(module: ExtensionModule, overrides: Partial<FramedDeps> = {}): LoopFrames {
    const frames: LoopFrame[] = []
    const files = new Map<string, string>()
    const problems: { message: string; retry(): void }[] = []
    const players: LoopFrames['players'] = []
    const elements = new Map<LoopFrame, HTMLIFrameElement>()
    let inFlight = 0
    const later = (run: () => void) => {
        inFlight++
        setTimeout(() => {
            try {
                run()
            } finally {
                inFlight--
            }
        }, 0)
    }

    function openFrame(options: FrameElementOptions): FrameElement {
        const posted: PageMessage[] = []
        // What a frame posts is copied on its way, and read by the Client's checks as a frame's is.
        const toPage = (message: FrameMessage | Record<string, unknown>) =>
            later(() => {
                if (frame.removed) return
                const read = readFrameMessage(structuredClone(marked(message as FrameMessage)))
                if (read) options.onMessage(read)
            })
        const runtime = createRuntimeBridge(toPage, () => {})
        const frame: LoopFrame = {
            options,
            runtime,
            removed: false,
            say: toPage,
            loadAgain() {
                frame.unmount?.()
                frame.unmount = undefined
                // The element's own layer has seen the "ready" come from a new window (`readyKind`).
                later(() => {
                    if (!frame.removed) options.onLoadedAgain?.()
                })
            },
            posted,
        }

        async function start(init: FrameInit): Promise<void> {
            frame.init = init
            runtime.setCopies(init.copies)
            const supplied = nothingSupplied()
            frame.context = createFrameContext(init, runtime, supplied)
            module.activate(frame.context)
            if (init.role.kind === 'extension') {
                const sections = declaredSettingsSections(module)
                if (sections.length > 0) await runtime.call('settingsSections.declare', sections)
                return
            }
            frame.body = {} as HTMLElement
            frame.unmount = mountSurface(init, runtime, supplied, module, frame.context, { body: frame.body, watchHeight: (report) => void (frame.reportHeight = report) })
        }

        frames.push(frame)
        const element = { style: {} } as HTMLIFrameElement
        elements.set(frame, element)
        toPage({ type: 'ready' })
        return {
            element,
            post(message) {
                const copy = structuredClone(message)
                posted.push(copy)
                later(() => {
                    if (frame.removed) return
                    if (copy.type === 'init') {
                        inFlight++
                        start(copy.init)
                            .then(
                                () => toPage({ type: 'started' }),
                                (error: unknown) => toPage({ type: 'failed', message: error instanceof Error ? error.message : String(error) }),
                            )
                            .finally(() => inFlight--)
                    } else runtime.receive(copy)
                })
            },
            remove() {
                frame.removed = true
                frame.unmount?.()
            },
        }
    }

    const deps: FramedDeps = {
        client: fakeClientServices(),
        fetchText: (url) => (files.has(url) ? Promise.resolve(files.get(url)!) : Promise.reject(new Error(`${url} answered 404.`))),
        openFrame,
        controlsCss: '.gk-button{}',
        tokens: () => ({ '--gk-text': '#111' }),
        look: () => ({ fontFamily: 'sans-serif', fontSize: '16px', lineHeight: '24px', color: 'rgb(17, 17, 17)' }),
        onResize: () => () => {},
        afterPaint: (run) => run(),
        nativeApp: false,
        showProblem(_into, message, retry) {
            const problem = { message, retry }
            problems.push(problem)
            return () => void problems.splice(problems.indexOf(problem), 1)
        },
        showPlayer(into, player) {
            const shown: LoopFrames['players'][number] = { into, ...player }
            players.push(shown)
            return {
                resize(height, maxWidth) {
                    shown.height = height
                    if (maxWidth === undefined) delete shown.maxWidth
                    else shown.maxWidth = maxWidth
                },
                hide: () => void players.splice(players.indexOf(shown), 1),
            }
        },
        openTab: () => {},
        pressed: () => true,
        copyText: () => {},
        keepKeyboardIn: () => () => {},
        ...overrides,
    }

    return {
        deps,
        frames,
        files,
        problems,
        players,
        elements,
        async settle() {
            // Messages cause promises, which cause messages: wait until nothing has been in flight for a few turns running.
            for (let quiet = 0, round = 0; quiet < 4 && round < 200; round++) {
                await new Promise<void>((resolve) => setTimeout(resolve, 0))
                quiet = inFlight === 0 ? quiet + 1 : 0
            }
        },
        frame(kind) {
            const found = frames.findLast((candidate) => !candidate.removed && candidate.init?.role.kind === kind)
            if (!found) throw new Error(`No ${kind} frame is running.`)
            return found
        },
    }
}
