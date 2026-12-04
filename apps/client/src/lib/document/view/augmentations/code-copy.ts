/**
 * Augmentation: the two copy controls of a [[Fenced Code Block]] (Editor Content Rules → Fenced Code
 * Blocks → Copying code).
 *
 * - **Copy code**, an icon button at the right edge of the opening fence's row, shown while the
 *   pointer is over the block or a caret is in it. It copies the block's code: no fence lines, and
 *   no indentation up to the fence column (`codeOfBlock`).
 * - **Copy line**, a copy icon that takes the place of a line's number while the pointer is over
 *   the number, and copies that line. A blank line has none, and neither has a touch screen, where
 *   nothing hovers.
 *
 * Both are buttons in a layer over the text, never widgets in it: a widget on a line is part of the
 * line to CodeMirror, which would measure the caret against it. The layer is redrawn from the
 * editor's state (which block the pointer is over, where the carets are), and each button finds
 * what it copies when it is pressed, from the block or line its place names now.
 *
 * The buttons are the shared action cluster's (inline-actions.ts), as a picture's are, so a copy
 * shows the same tick.
 */

import { type EditorState, type Extension, StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, layer, type LayerMarker, ViewPlugin } from '@codemirror/view'

import { codeOfBlock, codeOfLine } from '../../code-lines'
import { copyCodeText, sayCodeCopied } from '../../code-copy'
import type { FencedBlockRange } from '../../fenced-code'
import type { InlineAction } from '../../inline-action'
import { actionButtonTheme, buildActionCluster, confirmClusterAction } from './inline-actions'
import { collapseMayHaveChanged, shownCodeBlocks } from './rendered-common'
import { rangeRevealed, revealUpdated } from './reveal-policy'

/** The Commands the two buttons run, as their action attribute names them. */
const COPY_CODE = 'editor.copyCode'
const COPY_LINE = 'editor.copyCodeLine'

const CODE_ACTION: InlineAction = { command: COPY_CODE, icon: 'copy', label: 'Copy code', confirm: { icon: 'check', label: 'Copied' } }
const LINE_ACTION: InlineAction = { command: COPY_LINE, icon: 'copy', label: 'Copy line', confirm: { icon: 'check', label: 'Copied' } }

/** Icon sizes in px: the block's button is an icon button's, the line's fits a row of code. */
const CODE_ICON_PX = 16
const LINE_ICON_PX = 14

// ── Which blocks are drawn, and their code ───────────────────────────────────────────────────

/** The shown block one of whose lines, fences included, starts at or holds `pos`. */
function blockAt(state: EditorState, pos: number): FencedBlockRange | null {
    const line = state.doc.lineAt(pos).number - 1
    return shownCodeBlocks(state).find((block) => block.start <= line && line <= block.end) ?? null
}

/** A block's key across a transaction: the offset its opening fence's line starts at. */
const openerOf = (state: EditorState, block: FencedBlockRange) => state.doc.line(block.start + 1).from

/** The shown block whose opening fence's line starts at `opener`. */
function blockOpenedAt(state: EditorState, opener: number): FencedBlockRange | null {
    if (opener < 0 || opener > state.doc.length) return null
    const line = state.doc.lineAt(opener)
    if (line.from !== opener) return null
    return shownCodeBlocks(state).find((block) => block.start === line.number - 1) ?? null
}

/** The code of `block`, or null when it holds none to copy: no line, or blank lines alone. */
function codeOf(state: EditorState, block: FencedBlockRange | null): string | null {
    if (!block) return null
    const code = codeOfBlock(state.doc.toString().split('\n'), block)
    return code.trim() === '' ? null : code
}

/** The code of the block that holds `pos`, a fence line of it included, or null where there is none to copy. */
export function codeAt(state: EditorState, pos: number): string | null {
    return codeOf(state, blockAt(state, pos))
}

/** The line that starts at `from` as its code, when it is a line of a shown block's code that is not blank. */
export function lineCodeAt(state: EditorState, from: number): string | null {
    if (from < 0 || from > state.doc.length) return null
    const line = state.doc.lineAt(from)
    const block = blockAt(state, from)
    if (!block || line.from !== from || line.number - 1 <= block.start || line.number - 1 >= block.end) return null
    const code = codeOfLine(line.text, block.fenceColumn)
    return code.trim() === '' ? null : code
}

// ── Where the pointer is ─────────────────────────────────────────────────────────────────────

/** What the pointer is over: a block, by its opener, and a line of it whose number the pointer is on. */
interface Hover {
    block: number | null
    line: number | null
}

const NOTHING: Hover = { block: null, line: null }
/** Exported with the field for the tests, which have no pointer to move. */
export const setHover = StateEffect.define<Hover>()

/** A line's start carried through a change: mapped forward, then snapped to its line's start, as the scroll bar's key is. */
function mapLineStart(state: EditorState, changes: { mapPos(pos: number, assoc: number): number }, pos: number | null): number | null {
    return pos === null ? null : state.doc.lineAt(changes.mapPos(pos, 1)).from
}

export const hoverField = StateField.define<Hover>({
    create: () => NOTHING,
    update(value, tr) {
        let next = value
        if (tr.docChanged && (next.block !== null || next.line !== null)) {
            next = { block: mapLineStart(tr.state, tr.changes, next.block), line: mapLineStart(tr.state, tr.changes, next.line) }
        }
        for (const effect of tr.effects) if (effect.is(setHover)) next = effect.value
        return next.block === value.block && next.line === value.line ? value : next
    },
})

/** The line whose number the copy icon stands in for: its number is not drawn under the icon. */
const numberHidden = Decoration.line({ class: 'gk-code-number-hidden' })

const hiddenNumbers = EditorView.decorations.compute([hoverField], (state): DecorationSet => {
    const { line } = state.field(hoverField)
    return line !== null && lineCodeAt(state, line) !== null ? Decoration.set([numberHidden.range(line)]) : Decoration.none
})

/** The box a line's number is drawn in, in viewport px, or null for a row that shows none. */
function numberBox(lineEl: HTMLElement): { left: number; right: number; inkRight: number } | null {
    if (!lineEl.hasAttribute('data-code-line')) return null
    const before = getComputedStyle(lineEl, '::before')
    const width = parseFloat(before.width) || 0
    if (width === 0) return null
    const left = lineEl.getBoundingClientRect().left + (parseFloat(before.left) || 0)
    return { left, right: left + width, inkRight: left + width - (parseFloat(before.paddingRight) || 0) }
}

/** What the pointer at `event` is over. A button of this augmentation names its block and line itself. */
function hoverAt(view: EditorView, event: PointerEvent): Hover {
    const target = event.target instanceof Element ? event.target : null
    if (!target || !view.dom.contains(target)) return NOTHING
    const button = target.closest<HTMLElement>('.gk-code-copy')
    if (button) return hoverOfButton(button)
    const bar = target.closest<HTMLElement>('.gk-code-scrollbar')
    if (bar) return { block: Number(bar.dataset.gkCodeBlock), line: null }
    const lineEl = target.closest<HTMLElement>('.cm-line.gk-code-block')
    return lineEl ? hoverOfLine(view, lineEl, event.clientX) : NOTHING
}

/** The block and line one of this augmentation's buttons names. */
function hoverOfButton(button: HTMLElement): Hover {
    const line = button.dataset.gkLine
    return { block: Number(button.dataset.gkBlock), line: line === undefined ? null : Number(line) }
}

/** The block a row of code is in, and the row's line when the pointer at `x` is on its number and the line has code to copy. */
function hoverOfLine(view: EditorView, lineEl: HTMLElement, x: number): Hover {
    const pos = view.posAtDOM(lineEl)
    const block = blockAt(view.state, pos)
    if (!block) return NOTHING
    const from = view.state.doc.lineAt(pos).from
    const box = numberBox(lineEl)
    const onNumber = box !== null && x >= box.left && x < box.right && lineCodeAt(view.state, from) !== null
    return { block: openerOf(view.state, block), line: onNumber ? from : null }
}

/**
 * Follows the pointer over the editor. The listeners are on the editor's own element, which holds
 * the layer as well as the text, so the pointer on a button is still over its block. A finger is
 * left out: it hovers nothing, and the mouse events a tap raises would leave an icon behind.
 */
const pointerTracker = ViewPlugin.fromClass(
    class {
        private readonly move: (event: PointerEvent) => void
        private readonly leave: () => void
        private named = false

        constructor(private readonly view: EditorView) {
            this.move = (event) => this.set(event.pointerType === 'touch' ? NOTHING : hoverAt(view, event))
            this.leave = () => this.set(NOTHING)
            view.dom.addEventListener('pointermove', this.move)
            view.dom.addEventListener('pointerleave', this.leave)
        }

        /**
         * CodeMirror hides every layer from assistive technology, since its own hold only drawings
         * of the caret and the selection. This one holds buttons, each with its name.
         */
        update(): void {
            if (this.named) return
            const layerEl = this.view.scrollDOM.querySelector(':scope > .gk-code-copy-layer')
            if (!layerEl) return
            layerEl.removeAttribute('aria-hidden')
            this.named = true
        }

        private set(next: Hover): void {
            const now = this.view.state.field(hoverField)
            if (now.block !== next.block || now.line !== next.line) this.view.dispatch({ effects: setHover.of(next) })
        }

        destroy(): void {
            this.view.dom.removeEventListener('pointermove', this.move)
            this.view.dom.removeEventListener('pointerleave', this.leave)
        }
    },
)

// ── The buttons ──────────────────────────────────────────────────────────────────────────────

/**
 * One button of the layer, placed by the point its right edge and vertical centre sit on (the
 * theme's transform does the rest). A block's button also has a `ceiling`, the highest its top edge
 * may stand: a button a finger needs is taller than the fence's row, and centred on that row it
 * would stand above the panel, so it hangs down from the ceiling instead. A redraw moves the same
 * button and never rebuilds it: a tick showing after a copy stays, and a pointer over the button
 * keeps it.
 */
class CopyButton implements LayerMarker {
    constructor(
        private readonly view: EditorView,
        readonly kind: 'code' | 'line',
        /** The opener of the button's block. */
        readonly block: number,
        /** The start of the button's line, for a line's button. */
        readonly line: number | null,
        /** The line's number, which the button's name carries. */
        readonly number: string,
        readonly right: number,
        readonly centre: number,
        /** The highest the button's top edge may stand, or null when only the centre places it. */
        readonly ceiling: number | null = null,
    ) {}

    eq(other: CopyButton): boolean {
        return (
            other.kind === this.kind &&
            other.block === this.block &&
            other.line === this.line &&
            other.number === this.number &&
            Math.abs(other.right - this.right) < 0.5 &&
            Math.abs(other.centre - this.centre) < 0.5 &&
            Math.abs((other.ceiling ?? 0) - (this.ceiling ?? 0)) < 0.5
        )
    }

    draw(): HTMLElement {
        const { view } = this
        const code = this.kind === 'code'
        const wrap: HTMLElement = buildActionCluster<string>(view, {
            className: `gk-code-copy gk-code-copy--${this.kind}`,
            buttonClass: 'gk-code-copy-button',
            actionAttr: 'data-code-action',
            name: code ? '' : this.number,
            actions: [code ? CODE_ACTION : LINE_ACTION],
            size: code ? CODE_ICON_PX : LINE_ICON_PX,
            // Read when the button is pressed, from the place the button names then.
            resolveTarget: (): string | null => (code ? codeOfOpener(view.state, Number(wrap.dataset.gkBlock)) : lineCodeAt(view.state, Number(wrap.dataset.gkLine))),
            run: (_command, text) => copyCodeText(text, code ? 'the code' : 'the line'),
        })
        for (const button of wrap.querySelectorAll('button')) {
            // A pointer's control: the keyboard copies a line by selecting it, and the block from its menu.
            button.tabIndex = -1
            // The cluster names a button "label name", and a block's button has no name to add.
            if (code) button.setAttribute('aria-label', CODE_ACTION.label)
        }
        this.place(wrap)
        return wrap
    }

    update(dom: HTMLElement, previous: CopyButton): boolean {
        // Only the same button moves in place. One for another block or line is built again, so a
        // tick showing for the copy before is never carried to it.
        if (previous.kind !== this.kind || previous.block !== this.block || previous.line !== this.line) return false
        this.place(dom)
        return true
    }

    private place(wrap: HTMLElement): void {
        wrap.style.left = `${this.right}px`
        if (this.ceiling === null) {
            wrap.style.top = `${this.centre}px`
        } else {
            // From the ceiling down, at least as tall as twice the way to the centre: a button that
            // fits is centred on the row, and a taller one starts at the ceiling and grows downwards.
            wrap.style.top = `${this.ceiling}px`
            wrap.style.minHeight = `${Math.max(0, 2 * (this.centre - this.ceiling))}px`
        }
        wrap.dataset.gkBlock = String(this.block)
        if (this.line === null) delete wrap.dataset.gkLine
        else wrap.dataset.gkLine = String(this.line)
    }
}

/** The code of the block opened at `opener`, or null when no block with code opens there now. */
function codeOfOpener(state: EditorState, opener: number): string | null {
    return codeOf(state, blockOpenedAt(state, opener))
}

/** The `.cm-line` element containing `pos`, or null when CodeMirror has not rendered it. */
function lineElementAt(view: EditorView, pos: number): HTMLElement | null {
    let el: Node | null = view.domAtPos(pos).node
    if (el && el.nodeType === Node.TEXT_NODE) el = el.parentElement
    while (el && !(el as HTMLElement).classList?.contains('cm-line')) el = (el as HTMLElement).parentElement
    return (el as HTMLElement | null) ?? null
}

/**
 * The openers of the blocks that show their button: the one under the pointer, and each one the
 * selection touches, by the one reveal rule (reveal-policy.ts), which is also what brightens a
 * block's fences. A block with no code to copy shows none.
 */
export function blocksWithButton(state: EditorState): Set<number> {
    const openers = new Set<number>()
    const hovered = state.field(hoverField, false)?.block ?? null
    for (const block of shownCodeBlocks(state)) {
        if (codeOf(state, block) === null) continue
        const opener = openerOf(state, block)
        if (opener === hovered || rangeRevealed(state, opener, state.doc.line(block.end + 1).to)) openers.add(opener)
    }
    return openers
}

/** A point of the layer's own coordinates: the scroller's content, as the selection layer's are. */
interface Origin {
    left: number
    top: number
}

/** The rendered row of the line starting at `pos`, or null when it is outside the lines CodeMirror has drawn. */
function drawnRow(view: EditorView, pos: number): HTMLElement | null {
    return pos < view.viewport.from || pos > view.viewport.to ? null : lineElementAt(view, pos)
}

/** How far inside the panel's top edge a block's button stays. */
const PANEL_INSET_PX = 3

/**
 * Copy code for the block opened at `opener`: on its opening fence's row, half the panel's right
 * padding in from its edge, and never above the panel's top.
 */
function codeButton(view: EditorView, opener: number, origin: Origin): CopyButton | null {
    const lineEl = drawnRow(view, opener)
    const block = blockOpenedAt(view.state, opener)
    if (!block || !lineEl?.classList.contains('gk-code-block-first')) return null
    const rect = lineEl.getBoundingClientRect()
    // The fence's own row: an opener on a bullet's line is taller than its text.
    const row = view.coordsAtPos(Math.min(opener + block.fenceColumn, view.state.doc.lineAt(opener).to), 1) ?? rect
    const padRight = parseFloat(getComputedStyle(lineEl).paddingRight) || 0
    // The panel is the row's `::after`, which starts below the row's top on a bullet's line.
    const panelTop = rect.top + (parseFloat(getComputedStyle(lineEl, '::after').top) || 0)
    const right = rect.right - Math.max(padRight / 2, PANEL_INSET_PX) - origin.left
    return new CopyButton(view, 'code', opener, null, '', right, (row.top + row.bottom) / 2 - origin.top, panelTop + PANEL_INSET_PX - origin.top)
}

/** The copy icon of the line whose number the pointer is on: where the number's last digit is drawn. */
function lineButton(view: EditorView, origin: Origin): CopyButton | null {
    const { line, block } = view.state.field(hoverField)
    if (line === null || block === null || lineCodeAt(view.state, line) === null) return null
    const lineEl = drawnRow(view, line)
    const box = lineEl ? numberBox(lineEl) : null
    if (!lineEl || !box) return null
    const rect = lineEl.getBoundingClientRect()
    return new CopyButton(view, 'line', block, line, lineEl.getAttribute('data-code-line') ?? '', box.inkRight - origin.left, (rect.top + rect.bottom) / 2 - origin.top)
}

function markers(view: EditorView): CopyButton[] {
    const scroller = view.scrollDOM.getBoundingClientRect()
    const origin = { left: scroller.left - view.scrollDOM.scrollLeft * view.scaleX, top: scroller.top - view.scrollDOM.scrollTop * view.scaleY }
    const buttons = [...blocksWithButton(view.state)].map((opener) => codeButton(view, opener, origin))
    return [...buttons, lineButton(view, origin)].filter((button): button is CopyButton => button !== null)
}

const copyLayer = layer({
    above: true,
    class: 'gk-code-copy-layer',
    markers,
    update: (update) =>
        update.viewportChanged ||
        update.geometryChanged ||
        revealUpdated(update) ||
        update.startState.field(hoverField) !== update.state.field(hoverField) ||
        update.transactions.some(collapseMayHaveChanged),
})

/**
 * Copy the code of the block that holds `pos` (the caret, by default), for a Command or a menu row.
 * The block's own button shows the tick when it is on the screen, and a notice says so when it is
 * not. Resolves false when `pos` is in no block with code to copy, or the clipboard refused.
 */
export async function copyCodeAt(view: EditorView, pos = view.state.selection.main.head): Promise<boolean> {
    const block = blockAt(view.state, pos)
    const code = codeOf(view.state, block)
    if (!block || code === null) return false
    const opener = openerOf(view.state, block)
    if (!(await copyCodeText(code, 'the code'))) return false
    const button = view.dom.querySelector(`.gk-code-copy--code[data-gk-block="${opener}"]`)
    if (button) confirmClusterAction(button, COPY_CODE)
    else sayCodeCopied()
    return true
}

const theme = EditorView.baseTheme({
    // The layer itself takes no room and no pointer: only its buttons do.
    '.gk-code-copy-layer': { pointerEvents: 'none' },
    // A button is placed by the point its right edge and vertical centre sit on.
    '.gk-code-copy': {
        display: 'inline-flex',
        transform: 'translate(-100%, -50%)',
        pointerEvents: 'auto',
    },
    // A block's button hangs from the ceiling its marker gives it, centred in the height it is given.
    '.gk-code-copy--code': { transform: 'translate(-100%, 0)', alignItems: 'center' },
    // A line's icon stands where the number's last digit does: the button's padding is outside it.
    '.gk-code-copy--line': { marginLeft: '3px' },
    // Where a finger may press it, the block's button is big enough for one.
    '@media (any-pointer: coarse)': {
        '.gk-code-copy--code .gk-code-copy-button': { minWidth: '36px', minHeight: '36px' },
    },
    // The number under a line's icon is not drawn, and takes the space it had.
    '.cm-line.gk-code-block.gk-code-number-hidden[data-code-line]::before': { visibility: 'hidden' },
})

/** The copy controls of a Fenced Code Block. Registered after the code scroll (editor-extensions.ts). */
export function codeCopyAugmentation(): Extension {
    return [hoverField, hiddenNumbers, pointerTracker, copyLayer, actionButtonTheme('gk-code-copy-button'), theme]
}
