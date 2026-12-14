/**
 * Augmentation: dragging a Block by its dot (Editor Content Rules → Dragging a Block), as Logseq
 * does. The press that starts a drag is the fold controls' (`fold-controls.ts`): a mouse drag from a
 * dot, or a long press on a dot that then moves on a touch screen. From there this module follows
 * the pointer, draws a line where the Block would land, scrolls the editor near its top and bottom
 * edges, and on release dispatches the move worked out for that line (`block-drop.ts`). Escape, the
 * window losing focus, the editor going away, or a release where nothing can land, moves nothing.
 *
 * The drop line is a layer marker, like the fold chevron, so the text's DOM gains nothing.
 */

import { type Extension, StateEffect, StateField, type Transaction } from '@codemirror/state'
import { EditorView, layer, RectangleMarker, ViewPlugin } from '@codemirror/view'

import { isBulletLine, lineIndent } from '../../outliner'
import { analysisFor } from '../analysis/editor-analysis'
import { moveBlocksTransaction } from '../block-drag-move'
import { type DropPlan, dragRoots, planDrop } from '../block-drop'
import { editorScroller } from '../editor-scroller'

/** A drag under way: the 0-based roots it carries, and where they would land now. */
export interface BlockDrag {
    roots: number[]
    plan: DropPlan | null
    /** The drop line's left end, in viewport px, when there is a plan. */
    x: number
}

const setDrag = StateEffect.define<BlockDrag | null>()

export const blockDragField = StateField.define<BlockDrag | null>({
    create: () => null,
    update(value, tr) {
        for (const effect of tr.effects) if (effect.is(setDrag)) return effect.value
        if (!value || !tr.docChanged) return value
        // A peer's edit under a drag: the roots follow their lines, and the plan is worked out again.
        const roots = followRoots(value.roots, tr)
        return roots ? { roots, plan: null, x: 0 } : null
    },
})

/** The dragged roots' lines after `tr`, or null when one of them was deleted. */
function followRoots(roots: readonly number[], tr: Transaction): number[] | null {
    const out: number[] = []
    for (const root of roots) {
        const start = tr.startState.doc.line(root + 1).from
        const mapped = tr.changes.mapPos(start, 1)
        if (tr.changes.mapPos(start, -1) !== mapped) return null
        const line = tr.state.doc.lineAt(mapped)
        if (line.from !== mapped || !isBulletLine(line.text)) return null
        out.push(line.number - 1)
    }
    return out
}

/** How close to the scroller's top or bottom edge the pointer scrolls it, and how fast at the edge. */
const EDGE_PX = 48
const EDGE_SPEED_PX = 18
/** How far left of the text a pointer still drops: the fold column and the dots. */
const LEFT_REACH_PX = 48

/** The centre x (viewport px) of the dot on 0-based bullet line `i`, or null when it is not laid out. */
function dotX(view: EditorView, i: number): number | null {
    const line = view.state.doc.line(i + 1)
    if (!isBulletLine(line.text)) return null
    const marker = line.from + lineIndent(line.text)
    const a = view.coordsAtPos(marker)
    const b = view.coordsAtPos(marker + 1, -1)
    return a && b ? (a.left + b.left) / 2 : null
}

/**
 * How far one level of nesting moves a dot on screen, read once a drag starts: from the first bullet
 * in view that is the first child of the bullet just above it, or 1.5em where there is none.
 */
function levelStep(view: EditorView): number {
    const { outline } = analysisFor(view.state)
    const first = view.state.doc.lineAt(view.viewport.from).number - 1
    const last = view.state.doc.lineAt(view.viewport.to).number - 1
    for (let i = first + 1; i <= last; i++) {
        if (!isFirstChild(outline, i)) continue
        const a = dotX(view, i)
        const b = dotX(view, i - 1)
        if (a !== null && b !== null && a > b) return a - b
    }
    return 1.5 * (parseFloat(getComputedStyle(view.contentDOM).fontSize) || 16)
}

/** Whether 0-based line `i` is a bullet that is the first child of the bullet on the line above. */
function isFirstChild(outline: ReturnType<typeof analysisFor>['outline'], i: number): boolean {
    const [above, here] = [outline[i - 1], outline[i]]
    return !!above && !!here && here.owner === i && above.owner === i - 1 && here.depth === above.depth + 1
}

/** Whether viewport point `x`/`y` is over the editor's own text or its margin, in the part that shows. */
function overText(view: EditorView, x: number, y: number): boolean {
    const content = view.contentDOM.getBoundingClientRect()
    const scroller = editorScroller(view).getBoundingClientRect()
    const top = Math.max(content.top, scroller.top)
    const bottom = Math.min(content.bottom, scroller.bottom)
    return x >= content.left - LEFT_REACH_PX && x <= content.right && y >= top && y <= bottom
}

/** The bullet (0-based) whose block the row at viewport height `y` is in, its row's half under `y`, or null. */
function rowAt(view: EditorView, y: number): { row: number; half: 'top' | 'bottom' } | null {
    const block = view.lineBlockAtHeight(y - view.documentTop)
    if (block.from > view.state.doc.length) return null
    const lineNumber = view.state.doc.lineAt(block.from).number
    const row = analysisFor(view.state).outline[lineNumber - 1]?.owner ?? -1
    if (row < 0) return null
    // The bullet's own line: its top half is above it. Anything lower in its block is under it.
    const top = row + 1 === lineNumber && y < block.top + view.documentTop + block.height / 2
    return { row, half: top ? 'top' : 'bottom' }
}

function holdTouch(event: TouchEvent): void {
    event.preventDefault()
}

/** A drag in progress in one editor: what it carries, where the pointer is, and how to end it. */
class DragSession {
    private pointer: { x: number; y: number }
    private frame = 0
    private planned: string | null = null
    private readonly step: number

    constructor(
        private readonly view: EditorView,
        private readonly touch: boolean,
        x: number,
        y: number,
    ) {
        this.pointer = { x, y }
        this.step = levelStep(view)
        document.addEventListener('pointermove', this.move)
        document.addEventListener('pointerup', this.up)
        document.addEventListener('pointercancel', this.cancel)
        document.addEventListener('keydown', this.key, true)
        window.addEventListener('blur', this.cancel)
        // A finger that moves would scroll the page: while a Block is held, it drags instead.
        if (touch) document.addEventListener('touchmove', holdTouch, { passive: false })
    }

    /** Where the Block would land with the pointer where it is now; dispatched only when that changed. */
    replan(): void {
        const drag = this.view.state.field(blockDragField, false)
        if (!drag) return this.end()
        const found = this.planAt(drag.roots)
        const key = found ? `${JSON.stringify(found.plan.choice.slot)}@${Math.round(found.x)}` : ''
        if (key === this.planned && (drag.plan === null) === (found === null)) return
        this.planned = key
        this.view.dispatch({ effects: setDrag.of({ roots: drag.roots, plan: found?.plan ?? null, x: found?.x ?? 0 }) })
    }

    private planAt(roots: readonly number[]): { plan: DropPlan; x: number } | null {
        const { view } = this
        const { x, y } = this.pointer
        // Only over the editor's own text and its margin: not over a Sidebar, another pane or the next day.
        const at = overText(view, x, y) ? rowAt(view, y) : null
        const rowX = at ? dotX(view, at.row) : null
        if (!at || rowX === null) return null
        const { row, half } = at
        const { outline } = analysisFor(view.state)
        const rowDepth = outline[row].depth
        const plan = planDrop(view.state, roots, row, half, rowDepth + (x - rowX) / this.step)
        if (!plan) return null
        const depth = (outline[plan.choice.ref]?.depth ?? rowDepth) + (plan.choice.child ? 1 : 0)
        return { plan, x: rowX + (depth - rowDepth) * this.step }
    }

    private readonly move = (event: PointerEvent) => {
        // A mouse whose button came up outside the window: the drag ended there, with nothing dropped.
        if (event.pointerType === 'mouse' && event.buttons === 0) return this.end()
        this.pointer = { x: event.clientX, y: event.clientY }
        this.replan()
        if (!this.frame) this.frame = requestAnimationFrame(this.scroll)
    }

    private readonly scroll = () => {
        this.frame = 0
        const scroller = editorScroller(this.view)
        const box = scroller.getBoundingClientRect()
        const { y } = this.pointer
        const step = y < box.top + EDGE_PX ? -EDGE_SPEED_PX : y > box.bottom - EDGE_PX ? EDGE_SPEED_PX : 0
        if (step === 0 || !this.view.state.field(blockDragField, false)) return
        scroller.scrollTop += step
        this.replan()
        this.frame = requestAnimationFrame(this.scroll)
    }

    private readonly up = () => {
        const drag = this.view.state.field(blockDragField, false)
        this.end()
        // A plan made before a peer's edit arrived is for text that has gone, and is not dropped.
        if (!drag?.plan || drag.plan.transaction.startState.doc !== this.view.state.doc) return
        // Made again against the state as it is now: ending the drag was a transaction of its own.
        const tr = moveBlocksTransaction(this.view.state, drag.roots, drag.plan.choice.slot)
        if (!tr) return
        this.view.dispatch(tr)
        // A finger's drop leaves the keyboard down: the caret is placed, the editor not focused.
        if (!this.touch) this.view.focus()
    }

    private readonly cancel = () => this.end()

    private readonly key = (event: KeyboardEvent) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        this.end()
    }

    end(): void {
        document.removeEventListener('pointermove', this.move)
        document.removeEventListener('pointerup', this.up)
        document.removeEventListener('pointercancel', this.cancel)
        document.removeEventListener('keydown', this.key, true)
        window.removeEventListener('blur', this.cancel)
        document.removeEventListener('touchmove', holdTouch)
        if (this.frame) cancelAnimationFrame(this.frame)
        this.frame = 0
        if (sessions.get(this.view) !== this) return
        sessions.delete(this.view)
        if (this.view.state.field(blockDragField, false)) this.view.dispatch({ effects: setDrag.of(null) })
    }
}

const sessions = new WeakMap<EditorView, DragSession>()

/** Ends a drag whose editor goes away mid-drag, so nothing is left listening on the document. */
const sessionOwner = ViewPlugin.define((view) => ({
    destroy() {
        const session = sessions.get(view)
        sessions.delete(view)
        session?.end()
    },
}))

/**
 * Start dragging the Block of bullet line `line` (1-based) from viewport point `x`/`y`. Returns false
 * when the editor has no drag (a feature set without it) or takes no edits, so the caller falls back.
 */
export function startBlockDrag(view: EditorView, line: number, x: number, y: number, touch: boolean): boolean {
    if (view.state.field(blockDragField, false) === undefined || view.state.readOnly) return false
    if (line < 1 || line > view.state.doc.lines || !isBulletLine(view.state.doc.line(line).text)) return false
    sessions.get(view)?.end()
    const session = new DragSession(view, touch, x, y)
    sessions.set(view, session)
    view.dispatch({ effects: setDrag.of({ roots: dragRoots(view.state, line), plan: null, x: 0 }) })
    session.replan()
    return true
}

/** The drop line: over or under the row the drop goes to, from the landing dot's column to the text's right edge. */
const dropLayer = layer({
    above: true,
    class: 'gk-block-drop-layer',
    markers(view) {
        const drag = view.state.field(blockDragField, false)
        const choice = drag?.plan?.choice
        if (!drag || !choice || choice.line >= view.state.doc.lines) return []
        const block = view.lineBlockAt(view.state.doc.line(choice.line + 1).from)
        const scroller = view.scrollDOM.getBoundingClientRect()
        const originLeft = scroller.left - view.scrollDOM.scrollLeft * view.scaleX
        const originTop = scroller.top - view.scrollDOM.scrollTop * view.scaleY
        const right = view.contentDOM.getBoundingClientRect().right - originLeft
        const left = drag.x - originLeft - 4
        const top = (choice.above ? block.top : block.bottom) + view.documentTop - originTop - 1
        return [new RectangleMarker('gk-block-drop-line', left, top, Math.max(24, right - left), 2)]
    },
    update: (update) => update.startState.field(blockDragField, false) !== update.state.field(blockDragField, false) || update.geometryChanged || update.viewportChanged,
})

/** While a Block is held, the pointer says so over the whole editor. */
const draggingClass = EditorView.contentAttributes.compute([blockDragField], (state): Record<string, string> => (state.field(blockDragField) ? { class: 'gk-block-dragging' } : {}))

const theme = EditorView.baseTheme({
    '.gk-block-drop-layer': { pointerEvents: 'none' },
    '.gk-block-drop-line': { backgroundColor: 'var(--gk-accent, #0a66c2)', borderRadius: '1px' },
    '.cm-content.gk-block-dragging, .cm-content.gk-block-dragging *': { cursor: 'grabbing' },
    // A long press on a dot picks its Block up: no callout and no text selection from the press.
    '.cm-bullet-dot': { WebkitTouchCallout: 'none', userSelect: 'none' },
})

/** Block drag: the drag's state, the drop line, the cursor, and the end of a drag whose editor goes. */
export function blockDragAugmentation(): Extension {
    return [blockDragField, sessionOwner, dropLayer, draggingClass, theme]
}
