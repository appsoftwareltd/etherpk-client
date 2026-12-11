/**
 * The tab renderer, which is dockview's default one plus a kind icon and three indicators: a pin,
 * a star and a mark.
 *
 * A tab strip is exactly where someone scans to answer "what have I left open", and two facts
 * about a tab are not visible from its title. A **pinned** tab is one you have chosen to keep -
 * at the front of its [[Pane]], out of reach of the bulk-close rows - and the pin at its leading
 * edge says so. The mark before the close button says what the document IS: a
 * [[Protected Document]]'s tab wears a padlock, closed when locked and open when readable; a
 * document a [[Publication]] names as an include wears a globe, since its text is on a website.
 * One slot for both, because the two exclude each other: a protected document is never
 * published, and protecting a public one withdraws it first. A **[[Favourite]]**'s tab wears a
 * star in a slot of its own ahead of the mark, since a favourite can be protected or published
 * too, and then the tab shows both. The icon before the title is the
 * View kind's own (`ViewRegistryEntry.icon`) - the Explorer's tab wears the graph glyph
 * ahead of the graph's name - and, unlike the indicators, never changes while the tab lives.
 *
 * **A capped title.** The title is drawn about `titleCharsFor` characters wide (the View
 * registry's `tabTitleChars`) and ellipsised past that, so one long document name cannot push
 * every other tab off the strip. The cap is CSS (`--gk-tab-title-width`, compass-theme.css), not
 * a cut in the string: the whole title stays the tab's text, for its accessible name, and a
 * clipped one shows in full as a tooltip.
 *
 * **Indicators, not controls.** Clicking a tab focuses it — that is what a tab is for — and a
 * second action inside one is a mis-click away from either losing your place or throwing away a
 * key you were using. Pinning has its home in the tab's [[Context Menu]]; locking has two: the
 * inline marker on the block itself, and the Command Menu.
 *
 * Written out rather than subclassing `DefaultTab` because that class is not exported from
 * `dockview-core`. The parts reproduced here are the whole of it: a title element, a close action,
 * and a title-change subscription. Drag, drop and activation are handled by dockview's own `Tab`
 * wrapper around this renderer, not by it.
 */
import type { GroupPanelPartInitParameters, ITabRenderer } from 'dockview-core'

import { setTrustedMarkup } from '#lib/security/trusted-types.js'
import { iconSvg } from '#lib/surface/icons.js'

/** The mark a tab wears, if any: which glyph, and the title that explains it on hover. */
export interface TabMark {
    state: 'locked' | 'unlocked' | 'include'
    title: string
}

export interface TabRendererOptions {
    /** The mark for the document behind `panelId`, re-read on every render; null for none. */
    markFor: (panelId: string) => TabMark | null
    /** Whether what `panelId` shows is one of the person's [[Favourite]]s, re-read on every render. */
    favouriteFor: (panelId: string) => boolean
    /**
     * Whether the file behind `panelId` has [[Unsaved Edits]] (ADR 0235), re-read on every render.
     * Its close button then shows a dot, and the cross only under the pointer, as VS Code does.
     */
    unsavedFor?: (panelId: string) => boolean
    /** Whether the View behind `panelId` is pinned, re-read on every render. */
    pinnedFor: (panelId: string) => boolean
    /** The icon name the View kind behind `panelId` registered, or undefined for none. */
    iconFor: (panelId: string) => string | undefined
    /** How many characters wide the title behind `panelId` may be drawn before its ellipsis. */
    titleCharsFor: (panelId: string) => number
    /**
     * Close the tab for `panelId`: what the close button does. The adapter's, not dockview's own
     * `api.close()`, which deletes an emptied group even when it is the whole editor area.
     */
    close: (panelId: string) => void
}

/**
 * The average advance of a character of title text, in em of the tab's font (Inter).
 *
 * Not `1ch`: that is the width of "0", and Inter's digits are wider than its average letter, so
 * a 30ch cap showed about 40 characters of an ordinary title. Half an em is the measured average
 * of mixed-case words and spaces (0.49em for a 68-character title at 13px), so a cap of N
 * characters shows about N. Capitals and wide letters show fewer, narrow ones more.
 */
const AVERAGE_CHAR_EM = 0.5

/**
 * The width a tab title of `chars` characters is capped at, as a CSS length. Shared with the
 * mobile strip so the two presenters cap a title identically.
 */
export function tabTitleWidth(chars: number): string {
    return `${chars * AVERAGE_CHAR_EM}em`
}

/** What a favourite's star says on hover; shared with the mobile strip and the overflow list. */
export const FAVOURITE_MARK_TITLE = 'Favourite'

/** The glyph for each mark state; shared with the mobile strip so the two never drift. */
export function markIcon(state: TabMark['state']): 'lock' | 'lock-open' | 'globe' {
    return state === 'locked' ? 'lock' : state === 'unlocked' ? 'lock-open' : 'globe'
}

/**
 * Every live tab's render callback.
 *
 * Neither locking nor pinning is a dockview event, so nothing would repaint the indicators on
 * their own — and the one thing worse than no indicator is one that says unlocked after you
 * locked. There is a single dockview per app, so a module-level set is the whole of the
 * bookkeeping needed.
 */
const liveTabs = new Set<() => void>()

/** Repaint every tab's indicators. Called when a lock state, a pin or a favourite changes. */
export function refreshTabIndicators(): void {
    for (const render of liveTabs) render()
}

/**
 * Dockview's own close cross, reproduced.
 *
 * `createCloseButton` is internal to `dockview-core` and not exported, and this renderer replaces
 * the default tab for **every** panel in the app — so drawing our own cross here would silently
 * restyle every close button as a side-effect of adding a padlock. The `dv-svg` class carries
 * dockview's `fill: currentcolor; stroke-width: 0` from its stylesheet.
 */
function closeButton(): SVGElement {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttributeNS(null, 'height', '11')
    svg.setAttributeNS(null, 'width', '11')
    svg.setAttributeNS(null, 'viewBox', '0 0 28 28')
    svg.setAttributeNS(null, 'aria-hidden', 'false')
    svg.setAttributeNS(null, 'focusable', 'false')
    svg.classList.add('dv-svg')
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttributeNS(
        null,
        'd',
        'M2.1 27.3L0 25.2L11.55 13.65L0 2.1L2.1 0L13.65 11.55L25.2 0L27.3 2.1L15.75 13.65L27.3 25.2L25.2 27.3L13.65 15.75L2.1 27.3Z',
    )
    svg.appendChild(path)
    return svg
}

export function createTabRenderer(options: TabRendererOptions): ITabRenderer {
    const element = document.createElement('div')
    element.className = 'dv-default-tab'

    // Before the title: pinned tabs lead the strip, and the mark that says why leads the tab.
    const pin = document.createElement('span')
    pin.className = 'gk-tab-pin'
    pin.setAttribute('aria-hidden', 'true')

    // The kind's icon, between the pin and the title. Decorative: the title says what the tab is.
    const icon = document.createElement('span')
    icon.className = 'gk-tab-icon'
    icon.setAttribute('aria-hidden', 'true')

    const content = document.createElement('div')
    content.className = 'dv-default-tab-content'

    // The star of a favourite, after the title and ahead of the mark, so a tab that is both a
    // favourite and protected shows the two side by side.
    const favourite = document.createElement('span')
    favourite.className = 'gk-tab-favourite'
    favourite.setAttribute('aria-hidden', 'true')

    // Between the title and the close button, so the close affordance stays where the muscle
    // memory expects it — the rightmost thing on the tab.
    const mark = document.createElement('span')
    mark.className = 'gk-tab-mark'
    mark.setAttribute('aria-hidden', 'true')

    const action = document.createElement('div')
    action.className = 'dv-default-tab-action'
    // The dot of a tab with unsaved edits, in the close button's place. CSS swaps it for the cross on hover.
    const unsavedDot = document.createElement('span')
    unsavedDot.className = 'gk-tab-unsaved-dot'
    unsavedDot.setAttribute('aria-hidden', 'true')
    action.append(closeButton(), unsavedDot)

    // What the dot says to a screen reader, read after the title: the tab's name becomes "notes.md, unsaved".
    const unsavedWord = document.createElement('span')
    unsavedWord.className = 'sr-only'

    element.append(pin, icon, content, unsavedWord, favourite, mark, action)

    let title: string | undefined
    let panelId = ''
    const disposers: (() => void)[] = []

    function renderPin(): void {
        const pinned = panelId ? options.pinnedFor(panelId) : false
        // `data-pinned` is what the overflow dropdown and the e2e specs read; the glyph is for eyes.
        if (element.dataset.pinned === String(pinned)) return
        element.dataset.pinned = String(pinned)
        if (pinned) {
            setTrustedMarkup(pin, iconSvg('pin', { size: 12 }))
            pin.title = 'Pinned'
        } else {
            pin.replaceChildren()
            pin.removeAttribute('title')
        }
    }

    function renderFavourite(): void {
        const is = panelId ? options.favouriteFor(panelId) : false
        // `data-favourite` is what the overflow dropdown and the e2e specs read.
        if (element.dataset.favourite === String(is)) return
        element.dataset.favourite = String(is)
        if (is) {
            setTrustedMarkup(favourite, iconSvg('star', { size: 13 }))
            // A title, not an aria-label, as the mark's is: the Explorer's Favourites list says
            // the same thing to a screen reader.
            favourite.title = FAVOURITE_MARK_TITLE
        } else {
            favourite.replaceChildren()
            favourite.removeAttribute('title')
        }
    }

    function renderMark(): void {
        const next = panelId ? options.markFor(panelId) : null
        if (next === null) {
            mark.replaceChildren()
            mark.removeAttribute('title')
            mark.dataset.state = ''
            return
        }
        if (mark.dataset.state !== next.state) setTrustedMarkup(mark, iconSvg(markIcon(next.state), { size: 13 }))
        mark.dataset.state = next.state
        // A title, not an aria-label: the icon is decorative to a screen reader, which gets the
        // same information from the document itself.
        mark.title = next.title
    }

    function renderUnsaved(): void {
        const is = panelId ? (options.unsavedFor?.(panelId) ?? false) : false
        // `data-unsaved` is what the CSS and the e2e specs read.
        if (element.dataset.unsaved === String(is)) return
        element.dataset.unsaved = String(is)
        unsavedWord.textContent = is ? ', unsaved' : ''
    }

    function renderIcon(): void {
        const name = panelId ? options.iconFor(panelId) : undefined
        if (icon.dataset.icon === (name ?? '')) return
        icon.dataset.icon = name ?? ''
        if (name) setTrustedMarkup(icon, iconSvg(name, { size: 13 }))
        else icon.replaceChildren()
    }

    function render(): void {
        if (content.textContent !== title) content.textContent = title ?? ''
        renderPin()
        renderIcon()
        renderFavourite()
        renderMark()
        renderUnsaved()
    }

    return {
        element,
        init(params: GroupPanelPartInitParameters) {
            title = params.title
            panelId = params.api.id
            // Which View the tab is, for the e2e specs and the random UI rules to read.
            element.dataset.panelId = panelId
            // Per kind, so fixed for the tab's life: set once rather than on every render.
            content.style.setProperty('--gk-tab-title-width', tabTitleWidth(options.titleCharsFor(panelId)))
            const titleChange = params.api.onDidTitleChange((event: { title: string }) => {
                title = event.title
                render()
            })
            disposers.push(() => titleChange.dispose())

            // preventDefault on pointerdown so pressing the close button never starts a tab drag.
            const onPointerDown = (event: Event) => event.preventDefault()
            const onClick = (event: MouseEvent) => {
                if (event.defaultPrevented) return
                event.preventDefault()
                options.close(panelId)
            }
            action.addEventListener('pointerdown', onPointerDown)
            action.addEventListener('click', onClick)
            disposers.push(() => action.removeEventListener('pointerdown', onPointerDown))
            disposers.push(() => action.removeEventListener('click', onClick))

            // A clipped title shows in full on hover. Decided as the pointer arrives, because
            // only layout knows whether this title in this font overflows its cap, and a title
            // that fits wants no tooltip repeating it.
            const onPointerEnter = () => {
                if (content.scrollWidth > content.clientWidth) content.title = title ?? ''
                else content.removeAttribute('title')
            }
            content.addEventListener('pointerenter', onPointerEnter)
            disposers.push(() => content.removeEventListener('pointerenter', onPointerEnter))

            liveTabs.add(render)
            disposers.push(() => liveTabs.delete(render))
            render()
        },
        update() {
            render()
        },
        dispose() {
            for (const dispose of disposers) dispose()
            disposers.length = 0
        },
    } as ITabRenderer
}
