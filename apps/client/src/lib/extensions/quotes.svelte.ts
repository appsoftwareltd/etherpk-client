/**
 * `context.quotes` (Proposed): blocks of the graph's text drawn read-only into an extension's
 * element, by the component the Backlinks list draws a block reference with (`QuotedOutline`), so a
 * quote in an extension looks exactly like one in the Backlinks panel: pictures, drawings, Mermaid,
 * maps, math, tables and code as the editor draws them, under the editor's bullets.
 *
 * The component's styles are the Client's own stylesheet's, so the drawing is styled where the
 * extension's View is in the page: a compiled-in extension's, or a loaded one that asks for page
 * isolation. Inside a shadow root it would draw unstyled.
 */
import { mount, unmount } from 'svelte'

import type { ExtensionQuotes } from '@appsoftwareltd/etherpk-extension-api'

import QuotedOutline from '#lib/document/view/QuotedOutline.svelte'

import { quotedOutlineProps } from './quote-props'

export function extensionQuotes(): ExtensionQuotes {
    return {
        mount(element, options) {
            const props = $state(quotedOutlineProps(options))
            const component = mount(QuotedOutline, { target: element, props })
            let destroyed = false
            return {
                update(next) {
                    if (destroyed) return
                    Object.assign(props, quotedOutlineProps(next))
                },
                destroy() {
                    if (destroyed) return
                    destroyed = true
                    void unmount(component)
                },
            }
        },
    }
}
