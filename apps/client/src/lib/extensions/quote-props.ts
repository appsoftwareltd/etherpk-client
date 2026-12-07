/**
 * What `QuotedOutline` draws for an extension's quote (`context.quotes`, `quotes.svelte.ts`), from the
 * options the extension gives. Apart from the component, so the rules can be tested without Svelte.
 */
import type { QuoteOptions } from '@appsoftwareltd/etherpk-extension-api'

/** The props `QuotedOutline` draws a quote with. */
export interface QuotedOutlineProps {
    nodes: { text: string; depth: number; done?: boolean }[]
    sourceConcept: string
    sourcePanelId: string | undefined
    opensBeside: boolean
    bullets: boolean
    standalone: true
}

/**
 * A quote's options as the outline's props. A block's depth is a whole level, never under the first
 * block's. Throws for links that open beside a tab the quote does not name, which would otherwise
 * open as an ordinary click does and take the extension's tab out of view.
 */
export function quotedOutlineProps(options: QuoteOptions): QuotedOutlineProps {
    if (options.opensBeside === true && options.panelId === undefined) throw new Error('A quote that opens its links beside its tab needs the panelId of that tab.')
    return {
        nodes: options.blocks.map((block) => ({ text: block.text, depth: Math.max(0, Math.floor(block.depth)), ...(typeof block.done === 'boolean' ? { done: block.done } : {}) })),
        sourceConcept: options.document,
        sourcePanelId: options.panelId,
        opensBeside: options.opensBeside ?? false,
        bullets: options.bullets ?? true,
        standalone: true,
    }
}
