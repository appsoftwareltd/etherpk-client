/**
 * The inline **action cluster** inside the editor: the row of small icon buttons that follows an
 * [[Asset Reference]] (`asset-link.ts`, `image-embed.ts`), a [[File Link]] (`markdown-link.ts`), or
 * a link to a concept an extension draws buttons for (`link-actions.ts`). One builder and one theme,
 * so the clusters look and behave the same; which actions each holds is its affordances module's
 * business (`asset-affordances.ts`, `link-affordances.ts`) or the extension's, because the
 * read-only rows show the same list with no CodeMirror anywhere near it (`InlineActions.svelte`).
 *
 * Every button resolves its target **at click time** through the caller's `resolveTarget`,
 * never from a position baked in when it was built: CodeMirror reuses widget DOM across edits,
 * so a stored offset goes stale the moment text above it changes.
 */
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

import { setTrustedMarkup } from '#lib/security/trusted-types.js'
import { iconSvg } from '#lib/surface/icons.js'
import { isApplePlatform } from '#lib/surface/keybindings.js'

import type { InlineAction } from '../../inline-action'
import { ignoreHeldKey } from './held-key'

/** How long an action's confirmation (the tick after a copy) stands in for its icon. */
const CONFIRM_MS = 1500

/** How long after a press ran on its mousedown a click with no pointer is still that press. */
const SAME_PRESS_MS = 500

export interface ActionClusterOptions<T> {
    /** Class on the container, for the surface's own styling. */
    className: string
    /** Class on each button; `${buttonClass}--done` marks the confirmation moment. */
    buttonClass: string
    /** The data attribute each button carries with its Command id (`data-asset-action`), which tests and the theme key on. */
    actionAttr: string
    /** What the buttons act on, read after the label: "Download q3-report.pdf", "Copy path /home/g/x". */
    name: string
    actions: InlineAction[]
    /** Icon size in px. */
    size: number
    /** The target for a click, resolved live; null means the click does nothing rather than acting on a guess. */
    resolveTarget: () => T | null
    /**
     * Run the Command; resolves true when it did its work, which is what shows the action's `confirm`.
     * `index` is the button's place in the row, for a cluster in which two buttons may share a Command.
     */
    run: (command: string, target: T, index: number) => Promise<boolean>
}

/** A button's accessible name: its label, then what it acts on, when the cluster names that. */
function withName(label: string, name: string): string {
    return name === '' ? label : `${label} ${name}`
}

/** What a button was painted with, so a confirmation can be shown on it from outside the cluster. */
interface Painted {
    action: InlineAction
    name: string
    size: number
    buttonClass: string
}

const painted = new WeakMap<HTMLButtonElement, Painted>()
/** The confirmation currently showing on each button; weak, so a button CodeMirror drops goes with it. */
const confirmTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>()

/**
 * Build the cluster. The editor is focused before a Command runs: a Command that edits acts on
 * whichever editor is ACTIVE, and with two documents open in split panes a click in the
 * unfocused one would otherwise be applied to the other.
 */
export function buildActionCluster<T>(view: EditorView, options: ActionClusterOptions<T>): HTMLElement {
    const wrap = document.createElement('span')
    wrap.className = options.className
    for (const [index, action] of options.actions.entries()) {
        const button = wrap.appendChild(document.createElement('button'))
        button.type = 'button'
        button.className = options.buttonClass
        button.dataset.tooltip = action.label
        button.setAttribute('aria-label', withName(action.label, options.name))
        button.setAttribute(options.actionAttr, action.command)
        // The icon markup is in-repo constant text (surface/icons.ts), never document content.
        setTrustedMarkup(button, iconSvg(action.icon, { size: options.size }))
        painted.set(button, { action, name: options.name, size: options.size, buttonClass: options.buttonClass })
        const press = () => {
            const target = options.resolveTarget()
            if (!target) return
            view.focus()
            const run = options.run(action.command, target, index)
            if (action.confirm) void run.then((done) => done && showConfirmation(button))
        }
        // When a press last ran on its mousedown.
        let ranAt = Number.NEGATIVE_INFINITY
        // mousedown, not click: the editor's own handlers act on mousedown, and letting one
        // through would place the caret (or select the picture) behind the dialog.
        button.addEventListener('mousedown', (event) => {
            // The primary button alone presses it. A right-click or a middle-click is the browser's
            // to read, as on any other button, and so is Ctrl with a click on a Mac, which is that
            // platform's right-click and arrives as the primary button.
            if (event.button !== 0 || (event.ctrlKey && isApplePlatform())) return
            event.preventDefault()
            event.stopPropagation()
            ranAt = event.timeStamp
            press()
        })
        // Enter or Space on the focused button, or a screen reader's press: a click with no pointer
        // behind it (`detail` 0). A pointer's has already run on its mousedown, as has that of a
        // screen reader that sends one before its click. Enter clicks as it goes down, and the press
        // gives the keyboard to the text, which must not hear its repeats.
        button.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') ignoreHeldKey(view.dom.ownerDocument, event)
        })
        button.addEventListener('click', (event) => {
            if (event.detail === 0 && event.timeStamp - ranAt > SAME_PRESS_MS) press()
        })
    }
    return wrap
}

/**
 * Give a cluster's buttons new words and icons where they stand, for a widget whose buttons are the
 * same Commands as before (`WidgetType.updateDOM`): an element that is kept keeps the pointer's
 * hover, its tooltip and the keyboard, which one built again would drop. False, with nothing
 * changed, when the Commands are not the ones the cluster was built with, in the same order.
 */
export function relabelActionCluster(wrap: Element, actions: readonly InlineAction[]): boolean {
    const buttons = [...wrap.querySelectorAll('button')]
    if (buttons.length !== actions.length || buttons.some((button, i) => painted.get(button)?.action.command !== actions[i].command)) return false
    for (const [i, button] of buttons.entries()) {
        const state = painted.get(button)!
        const action = actions[i]
        if (action.label !== state.action.label) {
            button.dataset.tooltip = action.label
            button.setAttribute('aria-label', withName(action.label, state.name))
        }
        if (action.icon !== state.action.icon) setTrustedMarkup(button, iconSvg(action.icon, { size: state.size }))
        painted.set(button, { ...state, action })
    }
    return true
}

/**
 * Stand the action's confirmation in for its icon for a moment - the tick after a copy - then
 * put the icon back. The button itself stays: swapping elements under a pointer that is still
 * over it would drop the hover, and with it the overlay. A button CodeMirror has rebuilt in the
 * meantime is detached, and painting it is harmless.
 */
export function showConfirmation(button: HTMLButtonElement): void {
    const state = painted.get(button)
    const confirm = state?.action.confirm
    if (!state || !confirm) return
    const paint = (icon: string, label: string, done: boolean) => {
        setTrustedMarkup(button, iconSvg(icon, { size: state.size }))
        button.dataset.tooltip = label
        button.setAttribute('aria-label', withName(label, state.name))
        button.classList.toggle(`${state.buttonClass}--done`, done)
    }
    paint(confirm.icon, confirm.label, true)
    // A second copy inside the window restarts it, rather than the first timer cutting it short.
    const pending = confirmTimers.get(button)
    if (pending) clearTimeout(pending)
    confirmTimers.set(
        button,
        setTimeout(() => {
            confirmTimers.delete(button)
            paint(state.action.icon, state.action.label, false)
        }, CONFIRM_MS),
    )
}

/**
 * Show the confirmation on the cluster's button for `command` when something outside the cluster
 * ran it: a click on the link text a cluster follows shares the button's tick, so the copy is
 * confirmed in place whichever was clicked.
 */
export function confirmClusterAction(wrap: Element, command: string): void {
    for (const button of wrap.querySelectorAll('button')) {
        if (painted.get(button)?.action.command === command) showConfirmation(button)
    }
}

/**
 * The theme every cluster shares. Quiet until wanted: the icons sit at low opacity and come up
 * when the pointer is over the line, the cluster, or one of them has keyboard focus; always
 * visible, since there is no hover on touch and this is the only affordance the link has. The
 * tick after a copy takes the accent so it reads as an outcome, not as another button.
 */
export function actionClusterTheme(className: string, buttonClass: string): Extension {
    return [actionButtonTheme(buttonClass), clusterTheme(className)]
}

const buttonThemes = new Map<string, Extension>()

/**
 * The look of a cluster's buttons alone, for a surface that draws them in a container of its own
 * (the overlay on a picture, image-embed.ts). One extension for each class, so two augmentations
 * that ask for the same buttons add the rules once.
 */
export function actionButtonTheme(buttonClass: string): Extension {
    let theme = buttonThemes.get(buttonClass)
    if (!theme) {
        theme = EditorView.baseTheme({
            [`.${buttonClass}`]: {
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '3px',
                border: 'none',
                borderRadius: '4px',
                background: 'transparent',
                color: 'var(--gk-text-muted, currentColor)',
                cursor: 'pointer',
                lineHeight: '0',
            },
            [`.${buttonClass}:hover`]: {
                background: 'var(--gk-surface-2, rgba(127,127,127,0.15))',
                color: 'var(--gk-text-default, currentColor)',
            },
            [`.${buttonClass}--done, .${buttonClass}--done:hover`]: { color: 'var(--gk-accent, #007ACC)' },
        })
        buttonThemes.set(buttonClass, theme)
    }
    return theme
}

/** The cluster's own box: where it sits on the line, and how quiet it is until wanted. */
function clusterTheme(className: string): Extension {
    return EditorView.baseTheme({
        [`.${className}`]: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: '2px',
            marginLeft: '4px',
            // Centred on the text, because a baseline sits a row of icons above it.
            verticalAlign: 'middle',
            opacity: '0.45',
            transition: 'opacity 120ms ease',
        },
        [`.${className}:hover, .${className}:focus-within`]: { opacity: '1' },
        [`.cm-line:hover .${className}`]: { opacity: '0.8' },
        // No hover to wait for on touch: fully visible there, as the read-only cluster is.
        '@media (hover: none)': {
            [`.${className}`]: { opacity: '1' },
        },
        '@media (prefers-reduced-motion: reduce)': {
            [`.${className}`]: { transition: 'none' },
        },
    })
}
