/**
 * How a document shows its [[Mind Map Block]] (ADR 0238): a quiet card that says what the block
 * holds, with **Open as mind map**, in place of its records. The map writes the block and a person
 * rarely reads it, and a letter typed into it by accident can leave a record unreadable or the block
 * unclosed. So the caret passes over the card, as it does over any [[Extension Fence]]'s widget, and
 * the text is shown only to someone who asks for it with **Show text**.
 *
 * Registered for the block's info word (`mindmap.map`) as an interactive fence, which the editor
 * mounts and guards. Core, not an extension: without it the editor would say the block is another
 * extension's.
 */

import type { InteractiveFence, InteractiveFenceContext } from '../view/augmentations/interactive-fence-contract'
import { parseRecord } from './map-block'

/** The card's height: a line that says what the block holds, and under it a row of two buttons. */
export const MAP_BLOCK_CARD_HEIGHT = 88

/** `count` of a thing, in words: "1 connector", "3 connectors". */
const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** The items of a list as a phrase: "a", "a and b", "a, b and c". */
const listed = (items: readonly string[]) => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)

/** What the block's `body` holds, as the card says it. */
export function mapBlockSummary(body: readonly string[]): string {
    const kinds = body.map((line) => parseRecord(line)?.kind)
    const count = (kind: string) => kinds.filter((each) => each === kind).length
    const parts = [
        [count('place'), 'position', 'positions'],
        [count('link'), 'connector', 'connectors'],
        [count('ink'), 'pen line', 'pen lines'],
        [count('fill'), 'colour', 'colours'],
        [count('icon'), 'icon', 'icons'],
    ] as const
    const held = parts.filter(([n]) => n > 0).map(([n, one, many]) => counted(n, one, many))
    return held.length > 0 ? `Mind map data: ${listed(held)}.` : 'Mind map data.'
}

export interface MapBlockCardDeps {
    /** Open the page named `concept` as a Mind Map. */
    open(concept: string): void
}

export function mindMapBlockFence(deps: MapBlockCardDeps): InteractiveFence {
    return {
        title: 'Mind map data',
        // The map reads its block only at column 0 (`findMapBlocks`): one inside a bullet is that bullet's code.
        atLineStartOnly: true,
        height: () => MAP_BLOCK_CARD_HEIGHT,
        mount(host: HTMLElement, context: InteractiveFenceContext) {
            let current = context
            // The placeholder's own box (`.gk-extension-fence-placeholder`), a quiet note in the block's place, laid out by
            // `.gk-mind-map-block` in the interactive fence's theme: what the block holds, and its buttons under it.
            const card = host.appendChild(document.createElement('div'))
            card.className = 'gk-extension-fence-placeholder gk-mind-map-block'
            card.setAttribute('data-testid', 'mind-map-block-card')
            const text = card.appendChild(document.createElement('p'))
            const buttons = card.appendChild(document.createElement('span'))
            buttons.className = 'gk-mind-map-block-buttons'
            const button = (label: string, testid: string, press: () => void) => {
                const made = buttons.appendChild(document.createElement('button'))
                made.type = 'button'
                made.className = 'gk-extension-fence-placeholder-show'
                made.textContent = label
                made.setAttribute('data-testid', testid)
                made.addEventListener('click', press)
                return made
            }
            const open = button('Open as mind map', 'mind-map-block-open', () => current.document !== null && deps.open(current.document))
            button('Show text', 'mind-map-block-show-text', () => current.editAsText())
            const draw = () => {
                text.textContent = mapBlockSummary(current.body)
                // A block quoted outside a page of the graph has no map to open.
                open.hidden = current.document === null
            }
            draw()
            return {
                update(next: InteractiveFenceContext) {
                    current = next
                    draw()
                },
                destroy() {
                    card.remove()
                },
            }
        },
    }
}
