/**
 * The rules of `context.embeddedEditors.mount` (Proposed, `embedded-editors.svelte.ts`): the
 * Client's document editor drawn into an extension's element, in the resizable box the [[Task
 * Editor]] and an extension's form draw their editors in (`BlocksField.svelte`, ADR 0225). It edits a
 * draft held in memory, or one part of a task in its document.
 *
 * Apart from Svelte, so they are tested in Node: which options an editor can be drawn with, the
 * defaults, what the extension is told and when, and an editor that is gone answering nothing.
 */
import type { EmbeddedEditorOptions, EmbeddedEditorSource, MountedEmbeddedEditor } from '@appsoftwareltd/etherpk-extension-api'

/** What the editor is drawn with: the extension's options, its callbacks guarded, the defaults filled in. */
export interface EmbeddedEditorProps {
    source: EmbeddedEditorSource
    label: string
    heightKey: string
    minRem: number
    hidden: boolean
    panelId?: string
    visibility?: EmbeddedEditorOptions['visibility']
    testId: string
    oninput(): void
    ondraftchange(text: string): void
    onopendocument?: () => void
}

/** An editor on screen, as the component that draws it is driven. */
export interface DrawnEmbeddedEditor {
    hide(hidden: boolean): void
    focus(): boolean
    text(): string
    shownLine(): { line: number; text: string } | null
    addFile(): Promise<void>
    remove(): void
}

/** Draws an editor into an element: the component in the Client, a stand-in in a test. */
export type DrawEmbeddedEditor = (element: HTMLElement, props: EmbeddedEditorProps) => DrawnEmbeddedEditor

/** The box's own height when the extension gives none, in rem: a few lines of text. */
const DEFAULT_MIN_REM = 10
/** The box's `data-testid` when the extension gives none. */
const DEFAULT_TEST_ID = 'embedded-editor'
/** A height key: one name among the ones `part-heights.ts` keeps, such as the Task Editor's `additionalContext`. */
const HEIGHT_KEY = /^[A-Za-z0-9_-]+$/
const TASK_PARTS = ['description', 'comments', 'additionalContext']

/** Throws, saying why, for a source no editor can show. */
function checkSource(source: EmbeddedEditorSource): void {
    const kind = (source as { kind?: unknown } | undefined)?.kind
    if (kind === 'draft') {
        if (typeof (source as { text?: unknown }).text !== 'string') throw new Error("A draft's text is a string.")
        return
    }
    if (kind !== 'task') throw new Error(`An embedded editor's source is a draft or a part of a task, not "${String(kind)}".`)
    const task = source as Extract<EmbeddedEditorSource, { kind: 'task' }>
    if (!TASK_PARTS.includes(task.part)) throw new Error(`A task part is description, comments or additionalContext, not "${String(task.part)}".`)
    if (typeof task.document !== 'string' || task.document.trim() === '') throw new Error("A task part names the task's document.")
    if (!Number.isInteger(task.line) || task.line < 0) throw new Error(`A task part's line is a whole number from 0, not ${String(task.line)}.`)
}

/** Throws, saying why, for options no editor can be drawn with. */
export function checkEmbeddedEditorOptions(options: EmbeddedEditorOptions): void {
    if (typeof options.label !== 'string' || options.label.trim() === '') throw new Error('An embedded editor needs a label.')
    if (typeof options.heightKey !== 'string' || !HEIGHT_KEY.test(options.heightKey)) {
        throw new Error(`An embedded editor's height key is letters, digits, hyphens and underscores, not "${String(options.heightKey)}".`)
    }
    checkSource(options.source)
    if (options.minRem !== undefined && !(Number.isFinite(options.minRem) && options.minRem > 0)) {
        throw new Error(`An embedded editor's smallest height is a number of rem above 0, not ${String(options.minRem)}.`)
    }
}

/**
 * `context.embeddedEditors.mount` over a way to draw the editor. The extension hears of changes
 * while the editor is up, and a failure of its own on hearing of one is logged and costs the editor
 * nothing. Taken away, the editor answers nothing: no focus, no text, no line, no file.
 */
export function mountedEmbeddedEditor(draw: DrawEmbeddedEditor, element: HTMLElement, options: EmbeddedEditorOptions): MountedEmbeddedEditor {
    checkEmbeddedEditorOptions(options)
    let destroyed = false
    let hidden = options.hidden ?? false
    /** Run an extension's callback while the editor is up, logging its own failure. */
    const tell = (callback: () => void) => {
        if (destroyed) return
        try {
            callback()
        } catch (error) {
            console.error('[extensions] an embedded editor could not handle a change', error)
        }
    }
    const onOpenDocument = options.onOpenDocument
    const drawn = draw(element, {
        source: options.source,
        label: options.label,
        heightKey: options.heightKey,
        minRem: options.minRem ?? DEFAULT_MIN_REM,
        hidden,
        panelId: options.panelId,
        visibility: options.visibility,
        testId: options.testId ?? DEFAULT_TEST_ID,
        oninput: () => tell(() => options.onInput?.()),
        ondraftchange: (text) => tell(() => options.onDraftChange?.(text)),
        onopendocument: onOpenDocument ? () => tell(() => onOpenDocument()) : undefined,
    })
    return {
        set(changes) {
            if (destroyed || changes.hidden === undefined || changes.hidden === hidden) return
            hidden = changes.hidden
            drawn.hide(hidden)
        },
        focus: () => (destroyed ? false : drawn.focus()),
        text: () => (destroyed ? '' : drawn.text()),
        shownLine: () => (destroyed ? null : drawn.shownLine()),
        addFile: () => (destroyed ? Promise.resolve() : drawn.addFile()),
        destroy() {
            if (destroyed) return
            destroyed = true
            drawn.remove()
        },
    }
}
