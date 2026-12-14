/**
 * The shared **popover menu** primitive (Dual Mode Editor.md → *Command Menu*). A
 * hand-rolled, cursor-anchored list popover on CodeMirror's `showTooltip` facet: a
 * `StateField` holding the open menu, a high-precedence keymap (↑/↓/Enter/Tab/Esc), mouse
 * handling (mousedown to accept, mousemove to highlight), and an imperative DOM styled
 * with Tailwind + the site's `--gk-*` tokens. Extracted from the wikilink completion
 * popover so both it and the Command Menu (the `/` slash menu) render the same chrome —
 * icon · label · detail rows — and own their keymap (Enter accepts instantly).
 *
 * The primitive is generic over a caller **menu state** `S` (anything carrying an
 * `anchor` doc position and a `selected` row index). The caller supplies `compute` (state
 * → menu | null), `rows` (menu → the rendered rows), and `accept` (do the side effect).
 * CM owns the positioning; we own the DOM.
 */

import { type EditorState, type Extension, Facet, Prec, StateEffect, StateField, type Transaction } from '@codemirror/state'
import { EditorView, keymap, showTooltip, tooltips, type Tooltip, type TooltipView } from '@codemirror/view'

import { setTrustedMarkup, type TrustedMarkup } from '#lib/security/trusted-types.js'

import { editorScroller } from '../editor-scroller'
import { isFindReplace, isFindSelect } from '../../find/find-edit'
import { activeCell } from '../table-cell'

/** The minimum a caller's menu state must carry: where to anchor, and the highlighted row. */
export interface PopoverBase {
    /** Opening marker: the preferred horizontal anchor, stable while the query is typed. */
    anchor: number
    /** Index of the highlighted row, or -1 for none, which leaves Enter and Tab to the editor. */
    selected: number
    /** Set once the person moves the highlight, so an answer landing leaves it where they put it. */
    moved?: boolean
}

/** One rendered row: an optional icon (inner `<svg>` markup), a label, and a detail hint. */
export interface PopoverRow {
    label: string
    detail?: string
    /** The row's icon, from `iconSvg`; omitted ⇒ no icon slot. */
    icon?: TrustedMarkup
    /** Extra `data-*` attributes set on the row element (e.g. a kind for styling/tests). */
    dataAttrs?: Record<string, string>
    /**
     * The heading the row is listed under. Neighbouring rows with the same one are drawn as a group
     * under it; the caller keeps a group's rows together. Omitted ⇒ the row is drawn with no heading.
     */
    group?: string
}

/** A run of neighbouring rows under one heading, or under none. `start` is the first row's index. */
export interface PopoverSection {
    group?: string
    start: number
    rows: PopoverRow[]
}

/**
 * `rows` as the menu draws them: each run of neighbouring rows with the same heading is one section.
 * A heading is drawn once per run and is never a row, so the highlight's index counts rows only and
 * the arrow keys pass from the last row under one heading to the first under the next.
 */
export function popoverSections(rows: readonly PopoverRow[]): PopoverSection[] {
    const sections: PopoverSection[] = []
    rows.forEach((row, i) => {
        const last = sections[sections.length - 1]
        if (last && last.group === row.group) last.rows.push(row)
        else sections.push({ group: row.group, start: i, rows: [row] })
    })
    return sections
}

export interface PopoverMenuOptions<S extends PopoverBase> {
    /** `data-testid` on the listbox element. */
    testid: string
    /** BEM-ish class prefix for the surface (`gk-wl-complete`, `gk-cmd-menu`, …). */
    classPrefix: string
    /**
     * Recompute the menu from editor state, or null to close it. A menu with no rows is open but
     * shows nothing and takes no keys, which keeps an `opensOn` menu alive through a query that
     * matches nothing for the moment.
     */
    compute(state: EditorState): S | null
    /** The rows to render for `menu`, in order (length defines navigation wrap-around). */
    rows(menu: S): PopoverRow[]
    /** Accept the row at `index`: mutate the doc / run side effects. Returns whether handled. */
    accept(view: EditorView, menu: S, index: number): boolean
    /**
     * Whether `tr` asks for this menu (slash-complete.ts). Absent, any edit or caret move that
     * `compute` answers for opens it. Present, only a transaction this says yes to opens it, a new
     * state starts with it closed, and one already open lasts while `compute` answers for its anchor.
     */
    opensOn?(tr: Transaction): boolean
    /** The list's accessible name, for a list whose rows do not say what picking one does. */
    label?(menu: S): string
    /** Where the menu says what it has open, for code outside it that must know (slash-complete.ts). */
    openMenu?: Facet<(state: EditorState) => S | null, readonly ((state: EditorState) => S | null)[]>
}

const TAILWIND_MENU =
    'relative overflow-y-auto rounded-md border ' +
    'border-[var(--gk-border-soft)] bg-[var(--gk-surface-1)] py-1 shadow-[var(--gk-shadow)]'
const TAILWIND_ITEM =
    'flex cursor-pointer select-none items-center gap-2 px-2.5 py-1.5 text-sm text-[var(--gk-text-default)]'
const TAILWIND_ITEM_SELECTED = 'bg-[var(--gk-surface-2)]'
// A heading over a group of rows: the rows' size, set apart by weight and the muted text colour
// (never by a smaller size or opacity, ADR 0106), and not something to pick.
const TAILWIND_GROUP_LABEL = 'cursor-default select-none px-2.5 pt-2 pb-1 text-sm font-semibold text-[var(--gk-text-muted)]'
// A rule between one group and the next, so the headings read as breaks in a long list.
const TAILWIND_GROUP_FOLLOWING = 'mt-1 border-t border-[var(--gk-border-soft)]'

/** Numbers each heading drawn, so every group can name its own heading (`aria-labelledby`). */
let headingCount = 0

/**
 * True while a popover is open against a control outside the editor (a Command Bar button at the
 * foot of the screen): the tooltip space is then the visible window, since the pane would leave the
 * button, and the popover with it, outside the space, where CodeMirror hides a tooltip. Always true in
 * an editor inside a dialog (`in-dialog.ts`), whose field is too small to hold a popover.
 */
export const tooltipsOverWindow = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) })

/** The visible part of the window: the visual viewport, which a phone's keyboard shortens. */
function visibleWindow(): { left: number; top: number; right: number; bottom: number } {
    const visual = window.visualViewport
    const top = visual?.offsetTop ?? 0
    const left = visual?.offsetLeft ?? 0
    return { left, top, right: left + (visual?.width ?? window.innerWidth), bottom: top + (visual?.height ?? window.innerHeight) }
}

/**
 * Where an editor's popovers may be drawn: CodeMirror places each one above or below the text inside
 * it, and shrinks it to the room it finds there. The visible window when the editor says so
 * ({@link tooltipsOverWindow}): a popover opened from a Command Bar button, and every popover of an
 * editor inside a dialog (`in-dialog.ts`), whose own box may be a line tall, so a popover there is
 * drawn at full size over the dialog. Otherwise the scroller that scrolls the editor, so a docked
 * document's popover does not spill into its neighbour.
 */
export function popoverSpace(view: EditorView): { left: number; top: number; right: number; bottom: number } {
    if (view.state.facet(tooltipsOverWindow)) return visibleWindow()
    return scrollerSpace(view)
}

// Share one facet across the completion extensions. The browser viewport alone is too wide
// for a docked document: a tooltip there can spill into its neighbour and create pane overflow.
// Every tooltip of the editor reads the same space: the completions' and the `showTooltip` popovers'
// (the Date Picker, the table size, the concept picker) alike.
const paneTooltips = tooltips({ tooltipSpace: popoverSpace })

/**
 * An editor whose popovers are held by the page, outside the editor's own box, and bounded by the
 * visible window: a [[Mind Map]]'s Node editor. Its box is a Node's, which may be a word wide and a
 * row tall, and it is drawn in the map's own space, which a transform moves and scales. A popover
 * placed inside such an editor has only the Node's box for room, and CodeMirror does not draw one it
 * has no room for: in a short Node the Command Menu and the completions never showed. Held by the
 * page's body they are placed against the window, over whatever is beside the Node, as a menu is.
 */
export function popoversOverPage(): Extension {
    return [tooltipsOverWindow.of(true), tooltips({ parent: document.body })]
}

/** The space inside the scroller that scrolls the editor. */
function scrollerSpace(view: EditorView): { left: number; top: number; right: number; bottom: number } {
    // The scroller that scrolls the editor bounds it: an older day in a Journal Roll is as tall
    // as its text, and its own scroller would let a menu run off the pane (editor-scroller.ts).
    const scroll = editorScroller(view)
    const rect = scroll.getBoundingClientRect()
    const viewport = view.dom.ownerDocument.documentElement
    const left = rect.left + scroll.clientLeft * view.scaleX
    const top = rect.top + scroll.clientTop * view.scaleY
    return {
        left: Math.max(0, left),
        right: Math.min(viewport.clientWidth, left + scroll.clientWidth * view.scaleX),
        top: Math.max(0, top),
        bottom: Math.min(viewport.clientHeight, top + scroll.clientHeight * view.scaleY),
    }
}

/**
 * Recompute every open popover from the state as it is now. A popover normally recomputes only on
 * a document or selection change; a caller whose rows come from somewhere asynchronous (the
 * frontmatter completion's index lookups) sends this with the answer, so the rows appear when it
 * lands rather than on the next keystroke.
 */
export const refreshPopovers = StateEffect.define<null>()

/**
 * Recompute the popovers that are open, and open none. For an answer that only adds rows to a menu
 * the person already has (the `#` helper's Free Tags): one that Escape, a pick or a blur has shut
 * stays shut, however late the answer comes.
 */
export const refreshOpenPopovers = StateEffect.define<null>()

/**
 * Shut every popover, and keep it shut through the transaction carrying this. A popover otherwise
 * recomputes on any document change, so a write that is not the user typing (a task's line menu)
 * would open one at a caret that happens to sit behind a `#`.
 */
export const closePopovers = StateEffect.define<null>()

/**
 * Scroll the list, and nothing else, so the highlighted row shows. `scrollIntoView` also scrolls
 * ancestors, the document pane among them, so only this list owns highlight scrolling. Called once
 * CodeMirror has sized and positioned the tooltip, so the first render cannot scroll an off-screen,
 * unmeasured wrapper into view.
 *
 * The first row under a heading brings the heading into view with it, so moving up through the list
 * shows which group the highlight has entered. The list is the rows' offset parent (`relative`), so
 * their offsets are measured from its top.
 */
function scrollRowIntoView(menuEl: HTMLElement, selected: number | undefined): void {
    const item = selected === undefined ? null : menuEl.querySelector<HTMLElement>(`[data-index="${selected}"]`)
    if (!item) return
    const heading = item.previousElementSibling?.hasAttribute('data-group-label') ? (item.previousElementSibling as HTMLElement) : null
    const top = (heading ?? item).offsetTop
    const bottom = item.offsetTop + item.offsetHeight
    if (top < menuEl.scrollTop) menuEl.scrollTop = top
    else if (bottom > menuEl.scrollTop + menuEl.clientHeight) menuEl.scrollTop = bottom - menuEl.clientHeight
}

export function popoverMenu<S extends PopoverBase>(opts: PopoverMenuOptions<S>): Extension {
    const { classPrefix: p } = opts

    const selectIndex = StateEffect.define<number>() // absolute highlight index
    const closeMenu = StateEffect.define<null>()

    const showing = (menu: S | null | undefined): boolean => menu != null && opts.rows(menu).length > 0

    /**
     * What the menu shows for `state`. Nothing while the caret is in a cell of a Table Grid: the
     * caret is drawn in the cell's own editor, which has this menu too, and opens it there
     * (table-cell-editor.ts). The document editor's would open as well, at the grid's edge.
     */
    const compute = (state: EditorState): S | null => (activeCell(state) ? null : opts.compute(state))

    /** The menu after an edit or a caret move. */
    function recompute(value: S | null, tr: Transaction): S | null {
        if (!opts.opensOn || opts.opensOn(tr)) return compute(tr.state)
        if (!value) return null
        const next = compute(tr.state)
        // A caret that reaches another marker has not asked for a menu there.
        return next?.anchor === tr.changes.mapPos(value.anchor, 1) ? next : null
    }

    /** The menu after a refresh. An answer landing is not the person doing anything, so the row they moved to stays highlighted. */
    function refreshed(value: S | null, next: S | null): S | null {
        if (!value?.moved || !next) return next
        return { ...next, moved: true, selected: Math.min(value.selected, opts.rows(next).length - 1) }
    }

    const menuField = StateField.define<S | null>({
        create: (state) => (opts.opensOn ? null : compute(state)),
        update(value, tr) {
            if (tr.effects.some((e) => e.is(closeMenu) || e.is(closePopovers))) return null
            for (const e of tr.effects) {
                if (e.is(selectIndex) && value) value = { ...value, selected: e.value, moved: true } as S
            }
            // Find puts the selection on a match, and replaces, while focus is in its box: neither
            // is the user typing here, so neither opens a popover, and one already open closes.
            if (isFindSelect(tr) || isFindReplace(tr)) return null
            if (tr.docChanged || tr.selection) return recompute(value, tr)
            const refresh = tr.effects.some((e) => e.is(refreshPopovers) || (value !== null && e.is(refreshOpenPopovers)))
            return refresh ? refreshed(value, recompute(value, tr)) : value
        },
        provide: (f) =>
            showTooltip.compute([f, 'selection'], (state): Tooltip | null => {
                return showing(state.field(f))
                    ? { pos: state.selection.main.head, above: false, strictSide: false, arrow: false, create: renderTooltip }
                    : null
            }),
    })

    // A popover belongs to the editor that has focus. When focus leaves - a click elsewhere, or a
    // context menu opened from the keyboard, which takes focus - the popover closes rather than
    // staying over whatever now has it.
    const closeOnBlur = EditorView.focusChangeEffect.of((state, focusing) =>
        !focusing && state.field(menuField, false) ? closeMenu.of(null) : null,
    )

    function accept(view: EditorView, index?: number): boolean {
        const menu = view.state.field(menuField)
        if (!menu) return false
        const accepted = opts.accept(view, menu, index ?? menu.selected)
        // An accept that edits the text recomputes the menu, closing it or offering the next
        // step. One that leaves the text alone (a pick that runs a Command) would leave the very
        // same menu open, so it is closed here.
        if (accepted && view.state.field(menuField, false) === menu) view.dispatch({ effects: closeMenu.of(null) })
        return accepted
    }

    function move(view: EditorView, delta: number): boolean {
        const menu = view.state.field(menuField)
        if (!menu) return false
        const n = opts.rows(menu).length
        if (n === 0) return false
        // From no highlight, Up goes to the last row as Down goes to the first.
        const from = menu.selected < 0 && delta < 0 ? 0 : menu.selected
        view.dispatch({ effects: selectIndex.of((from + delta + n) % n) })
        return true
    }

    function close(view: EditorView): boolean {
        const menu = view.state.field(menuField)
        if (!menu) return false
        view.dispatch({ effects: closeMenu.of(null) })
        // A menu showing nothing has nothing to dismiss, so the key goes on to whatever else wants it.
        return showing(menu)
    }

    function renderTooltip(view: EditorView): TooltipView {
        // CM adds `.cm-tooltip` to `dom`; the baseTheme below resets that wrapper and the
        // inner element carries the surface so Tailwind classes win cleanly.
        const dom = document.createElement('div')
        dom.className = p
        let queryRect: { top: number; bottom: number } | null = null

        const menuEl = document.createElement('div')
        menuEl.className = `${p}__menu ${TAILWIND_MENU}`
        menuEl.setAttribute('role', 'listbox')
        menuEl.setAttribute('data-testid', opts.testid)
        dom.appendChild(menuEl)

        function render(menu: S | null): void {
            if (!menu) return
            const label = opts.label?.(menu)
            if (label) menuEl.setAttribute('aria-label', label)
            menuEl.replaceChildren()
            for (const section of popoverSections(opts.rows(menu))) {
                const parent = section.group === undefined ? menuEl : renderGroup(section.group, menuEl.childElementCount > 0)
                section.rows.forEach((row, offset) => parent.appendChild(renderRow(row, section.start + offset, menu.selected)))
            }
        }

        /**
         * A group of rows under `heading`, appended to the list: `role="group"` named by its heading,
         * which is how a listbox says its options come in sets. The heading itself is no option, so
         * a screen reader announces it as the group's name when the highlight enters the group.
         */
        function renderGroup(heading: string, following: boolean): HTMLElement {
            const group = document.createElement('div')
            group.className = `${p}__group` + (following ? ` ${TAILWIND_GROUP_FOLLOWING}` : '')
            group.setAttribute('role', 'group')
            const label = document.createElement('div')
            label.id = `${p}-group-${++headingCount}`
            label.className = `${p}__group-label ${TAILWIND_GROUP_LABEL}`
            label.setAttribute('role', 'presentation')
            label.setAttribute('data-group-label', '')
            label.textContent = heading
            group.setAttribute('aria-labelledby', label.id)
            group.appendChild(label)
            menuEl.appendChild(group)
            return group
        }

        function renderRow(row: PopoverRow, i: number, selected: number): HTMLElement {
            const item = document.createElement('div')
            item.className = `${p}__item ${TAILWIND_ITEM}` + (i === selected ? ` ${TAILWIND_ITEM_SELECTED}` : '')
            item.setAttribute('role', 'option')
            item.setAttribute('aria-selected', String(i === selected))
            item.setAttribute('data-index', String(i))
            for (const [k, v] of Object.entries(row.dataAttrs ?? {})) item.setAttribute(k, v)

            if (row.icon) {
                const icon = document.createElement('span')
                icon.className = `${p}__icon inline-flex w-4 h-4 flex-none text-[var(--gk-text-subtle)]`
                setTrustedMarkup(icon, row.icon)
                item.appendChild(icon)
            }

            const label = document.createElement('span')
            label.className = `${p}__label min-w-0 flex-1 truncate`
            label.textContent = row.label
            item.appendChild(label)

            if (row.detail) {
                const detail = document.createElement('span')
                detail.className = `${p}__detail flex-none text-sm text-[var(--gk-text-muted)]`
                detail.textContent = row.detail
                item.appendChild(detail)
            }
            return item
        }

        // Mousedown (not click) so the editor keeps focus; accept the clicked row.
        menuEl.addEventListener('mousedown', (event) => {
            const target = event.target as HTMLElement | null
            // A press on a heading picks nothing, and must not take the focus from the editor either:
            // the menu closes when the editor loses it.
            if (target?.closest('[data-group-label]')) event.preventDefault()
            const el = target?.closest('[data-index]')
            if (!el) return
            event.preventDefault()
            accept(view, Number(el.getAttribute('data-index')))
        })
        // Hover moves the highlight (only when it actually changes).
        menuEl.addEventListener('mousemove', (event) => {
            const el = (event.target as HTMLElement | null)?.closest('[data-index]')
            if (!el) return
            const i = Number(el.getAttribute('data-index'))
            const menu = view.state.field(menuField)
            if (menu && menu.selected !== i) view.dispatch({ effects: selectIndex.of(i) })
        })

        render(view.state.field(menuField))
        return {
            dom,
            // CM's resize path caches the original height for this tooltip's lifetime. A
            // filtered list would keep that height, or be positioned using it after growing
            // the pane. Let CSS constrain the current content instead; CM still chooses its
            // side and position and remeasures whenever the wrapper's size changes.
            resize: false,
            getCoords(pos) {
                // Keep the menu steady horizontally, but include every visual line from the
                // opening marker to the caret when choosing below/above. Anchoring at `[[`
                // alone hides the rest of a wrapped query underneath the menu.
                const caret = view.coordsAtPos(pos)
                if (!caret) return { left: -1, right: -1, top: -1, bottom: -1 }
                const menu = view.state.field(menuField)
                const start = (menu && view.coordsAtPos(menu.anchor)) || caret
                const rect = { left: start.left, right: start.right, top: Math.min(start.top, caret.top), bottom: Math.max(start.bottom, caret.bottom) }
                queryRect = rect
                return rect
            },
            update(update) {
                render(update.state.field(menuField))
            },
            positioned(space) {
                // CM clamps the position but does not shrink a tooltip horizontally. Constrain
                // the wrapper, then let both label and detail truncate inside a narrow pane.
                dom.style.setProperty('--popover-space-width', `${Math.max(0, space.right - space.left) / view.scaleX}px`)
                if (queryRect) {
                    // Constrain to the larger space, letting CM choose the side. Using only
                    // its previous side's space can keep a tiny menu stuck there after resize.
                    // A max-height (not a fixed height) also shrinks with the filtered content.
                    const available = Math.max(0, queryRect.top - space.top, space.bottom - queryRect.bottom) / view.scaleY
                    dom.style.setProperty('--popover-space-height', `${available}px`)
                    // Preserve CM's insufficient-space hiding while opting out of its fixed
                    // height. Visibility keeps the wrapper measurable when room opens again.
                    dom.style.visibility = available < view.defaultLineHeight ? 'hidden' : ''
                }

                scrollRowIntoView(menuEl, view.state.field(menuField)?.selected)
            },
        }
    }

    // Active only while the menu shows rows; otherwise these keys fall through (each `run`
    // returns false when the field is null or has no rows). Higher precedence than the outliner keymap.
    const completionKeymap = Prec.highest(
        keymap.of([
            { key: 'ArrowDown', run: (v) => move(v, 1) },
            { key: 'ArrowUp', run: (v) => move(v, -1) },
            { key: 'Enter', run: (v) => accept(v) },
            { key: 'Tab', run: (v) => accept(v) },
            { key: 'Escape', run: close },
        ]),
    )

    const theme = EditorView.baseTheme({
        // Strip CM's default tooltip chrome; the inner menu carries the surface.
        // Width limits belong on the wrapper CM measures. Limiting only the inner list can
        // leave an invisible wide wrapper that shifts a long suggestion too far to the left.
        [`.cm-tooltip.${p}`]: {
            background: 'transparent', border: 'none', padding: '0', width: 'max-content',
            minWidth: 'min(15rem, var(--popover-space-width, 100vw))',
            maxWidth: 'min(24rem, var(--popover-space-width, 100vw))',
            // Bound the height CM measures, not only the painted list. A percentage height on
            // that child is initially indefinite: CM caches the full unscrolled list height,
            // positions the wrapper far above the caret, then the smaller menu leaves a gap.
            display: 'flex', flexDirection: 'column',
            maxHeight: 'min(16rem, var(--popover-space-height, 16rem))',
        },
        // Flex sizing keeps the visible surface flush with the height-constrained wrapper
        // when neither side has 16rem available, and scrolls just the rows.
        [`.${p}__menu`]: { maxWidth: '100%', minHeight: '0', flex: '1 1 auto' },
        [`.${p}__detail`]: { minWidth: '0', maxWidth: '60%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    })

    return [paneTooltips, menuField, closeOnBlur, completionKeymap, theme, opts.openMenu ? opts.openMenu.of((state) => state.field(menuField, false) ?? null) : []]
}
