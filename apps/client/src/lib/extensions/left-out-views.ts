/**
 * The open Views of an extension this app leaves out (`Catalogue.leftOut`, `store-rules.ts`).
 *
 * A Layout is kept on the device, so one saved by an app that had the extension still holds its
 * tabs: the app downloaded directly, updated to a store's build. Nothing in this app can draw such a
 * tab or bring its extension back, so it is closed as the Layout is restored. A tab left open would
 * say its View is not available, which is the notice for an extension a person can switch on or
 * install.
 *
 * The person's Sidebar Arrangement is left as it is: it follows the person to their other devices,
 * where the extension may be there.
 */
import type { LayoutController, Region } from '#lib/layout/types.js'

const REGIONS: readonly Region[] = ['main', 'left-sidebar', 'right-sidebar']

/** Whether `kind` is a View of one of the extensions `leftOut`: a manifest's View kinds are `<id>.<name>`. */
export function isViewOfLeftOut(leftOut: readonly string[], kind: string): boolean {
    return leftOut.some((id) => kind.startsWith(`${id}.`))
}

/** Close every open View of the extensions `leftOut`, in every region. The panels closed. */
export function closeViewsOfLeftOut(layout: Pick<LayoutController, 'regionViews' | 'closePanel'>, leftOut: readonly string[]): string[] {
    if (leftOut.length === 0) return []
    const closed: string[] = []
    for (const region of REGIONS) {
        for (const instance of layout.regionViews(region).views) {
            if (!isViewOfLeftOut(leftOut, instance.view.kind)) continue
            layout.closePanel(instance.panelId)
            closed.push(instance.panelId)
        }
    }
    return closed
}
