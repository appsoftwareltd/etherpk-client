/**
 * A Svelte component as an extension View: the `mount(element, props)` every View follows, with
 * the props in one reactive object so an `update` reaches the component as a prop change rather
 * than a remount. The Client has the same helper; an extension that reaches the Client only through
 * the Extension API keeps its own copy, as a loaded extension must.
 */
import type { MountedView, ViewContribution, ViewMountProps } from '@appsoftwareltd/etherpk-extension-api'
import { type Component, mount, unmount } from 'svelte'

export function svelteView<Extra extends object>(component: Component<ViewMountProps & Extra>, extra: Extra): ViewContribution {
    return {
        mount(element: HTMLElement, initial: ViewMountProps): MountedView {
            const props = $state({ ...initial, ...extra })
            const instance = mount(component, { target: element, props })
            return {
                update(next) {
                    Object.assign(props, next)
                },
                destroy() {
                    void unmount(instance)
                },
            }
        },
    }
}
