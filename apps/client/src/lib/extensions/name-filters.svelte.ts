/**
 * `context.nameFilters` (Proposed): a [[Name Filter]] drawn into an extension's own element
 * (`NameFilterBox.svelte`), so a concept is chosen in an extension's View with the words, keys and
 * ranking of names that the Tasks View's and a Kanban Board's concept boxes have. Those two draw
 * boxes of their own: the three are copies, not one component (MAINTENANCE.md).
 *
 * Like `context.quotes`, the box is styled by the Client's own stylesheet, so it draws where a
 * compiled-in extension's View is in the page. What `mount`, `set` and `destroy` do is in
 * `name-filter-box.ts`, apart from Svelte, where it is tested.
 */
import { mount, unmount } from 'svelte'

import type { ExtensionNameFilters } from '@appsoftwareltd/etherpk-extension-api'

import NameFilterBox from '#lib/components/NameFilterBox.svelte'

import { mountedNameFilter, type NameFilterIndex } from './name-filter-box'

/**
 * `environment.isDesktop` is asked each time the box draws, not once at the mount: the workspace
 * changes presenter when the window crosses the phone breakpoint (a rotation, a resize), and a
 * View an extension keeps mounted across that must draw its box at the new size. It follows the
 * change where the answer is read from Svelte state, as the workspace's is.
 */
export function extensionNameFilters(environment: { isDesktop(): boolean }, index: NameFilterIndex): ExtensionNameFilters {
    return {
        mount: (element, options) =>
            mountedNameFilter(
                (target, box) => {
                    let value = $state(box.value)
                    const component = mount(NameFilterBox, {
                        target,
                        props: {
                            get value() {
                                return value
                            },
                            get phone() {
                                return !environment.isDesktop()
                            },
                            label: box.label,
                            clearLabel: box.clearLabel,
                            index,
                            onchoose: box.onchoose,
                        },
                    })
                    return {
                        show(concept) {
                            value = concept
                        },
                        remove() {
                            void unmount(component)
                        },
                    }
                },
                element,
                options,
            ),
    }
}
