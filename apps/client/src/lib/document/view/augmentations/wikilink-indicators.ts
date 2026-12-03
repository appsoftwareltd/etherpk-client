/**
 * A link's indicators (`wikilink/indicators.ts`) as the editor draws them: an element straight after
 * the link's closing brackets, in the link's colour, that a click, a right-click or a long-press
 * treats as the link (`wikilink.ts` reads the concept from either). They are no part of the
 * document's text, so the caret never stops inside them and a copy never holds them.
 *
 * One builder for the two places a link is drawn in the editor: a line (`wikilink.ts`, as a
 * widget) and a table's cell (`markdown-table.ts`, as an element after the link's own).
 */
import type { Extension } from '@codemirror/state'
import { EditorView, WidgetType } from '@codemirror/view'

import { setTrustedMarkup } from '#lib/security/trusted-types.js'
import { iconSvg } from '#lib/surface/icons.js'

import { closesWikilink, hasIndicators, sameIndicators, WIKILINK_INDICATORS, type WikilinkIndicators } from '../../wikilink/indicators'

export { closesWikilink, hasIndicators, sameIndicators, type WikilinkIndicators }

/**
 * How far the indicators' box stands below the baseline of the text they follow: at the default
 * 16px, and as the CSS that keeps it in proportion to the text and in whole pixels. The quoted
 * line (`InlineMarkdown.svelte`) writes the same two values.
 */
const INDICATOR_DROP_PX = -3
const INDICATOR_DROP = 'round(-0.1875em, 1px)'

/** The class of the element holding a link's indicators. */
export const INDICATORS_CLASS = 'cm-wikilink-indicators'

/**
 * Everything a press on a link may land on: its text and its indicators. Both carry `data-concept`.
 * Keep in step with `LINK_SELECTORS` (link-cursor.ts), which gives both the pointer.
 */
export const WIKILINK_TARGET = `.cm-wikilink, .${INDICATORS_CLASS}`

/** The element holding the indicators of a link to `concept`. Call it only for a link that has some. */
export function wikilinkIndicatorsElement(concept: string, indicators: WikilinkIndicators): HTMLElement {
    const wrap = document.createElement('span')
    wrap.className = INDICATORS_CLASS
    wrap.setAttribute('data-augmentation', 'wikilink-indicators')
    // What a press opens, read by the link's own handlers.
    wrap.setAttribute('data-concept', concept)
    for (const { indicator, icon, label } of WIKILINK_INDICATORS) {
        if (!indicators[indicator]) continue
        const el = wrap.appendChild(document.createElement('span'))
        el.className = 'cm-wikilink-indicator'
        el.setAttribute('data-indicator', indicator)
        el.setAttribute('data-tooltip', label)
        // The icon markup is in-repo constant text (surface/icons.ts), never document content.
        setTrustedMarkup(el, iconSvg(icon, { size: 16, label }))
    }
    return wrap
}

/** A link's indicators on a line: a widget just after the link's closing brackets. */
export class WikilinkIndicatorsWidget extends WidgetType {
    constructor(
        readonly concept: string,
        readonly indicators: WikilinkIndicators,
    ) {
        super()
    }

    eq(other: WikilinkIndicatorsWidget): boolean {
        return other.concept === this.concept && sameIndicators(other.indicators, this.indicators)
    }

    toDOM(): HTMLElement {
        return wikilinkIndicatorsElement(this.concept, this.indicators)
    }

    /** The editor hears a press on the indicators, so the link's handlers open the page or raise its menu. */
    ignoreEvent(): boolean {
        return false
    }
}

/**
 * The indicators' look. The link's own colour, since they are part of the link, and no underline: an
 * icon is not text. Sized by the text they follow, so they grow with a heading and with the zoom,
 * and centred on the line as an Asset's extension is.
 */
export const wikilinkIndicatorsTheme: Extension = EditorView.baseTheme({
    [`.${INDICATORS_CLASS}`]: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '2px',
        marginLeft: '3px',
        color: 'var(--gk-accent, #007ACC)',
        // A whole number of pixels below the text's baseline, never `middle`: the browser rounds
        // the text and the icons to the screen's pixels separately, and a fraction between them
        // let a line's place on the page decide which way each went, so the icons stood a pixel
        // higher beside one link than beside the next. 3px at the default size centres them on a bracket.
        verticalAlign: `${INDICATOR_DROP_PX}px`,
        lineHeight: '0',
        userSelect: 'none',
    },
    // The same drop in proportion to the text, for a heading and the zoom, still in whole pixels.
    [`@supports (vertical-align: ${INDICATOR_DROP})`]: {
        [`.${INDICATORS_CLASS}`]: { verticalAlign: INDICATOR_DROP },
    },
    '.cm-wikilink-indicator': { display: 'inline-flex' },
    '.cm-wikilink-indicator svg': { width: '1em', height: '1em' },
})
