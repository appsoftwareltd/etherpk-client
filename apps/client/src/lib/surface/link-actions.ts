/**
 * The **link actions** Contribution Point: buttons an extension draws after every link to one
 * concept, such as Flashcards' Review button after `[[Flashcard]]`. The editor draws them
 * (`document/view/augmentations/link-actions.ts`) as it draws the buttons after an [[Asset
 * Reference]], and asks the extension again whenever it says its answers changed, or the
 * registrations do (`ContributionRegistry.subscribe`), so an extension switched off takes its
 * buttons with it.
 *
 * Extensions add them through their context (`editor.registerLinkActions`, Proposed), which puts
 * each button's id under the extension's own and takes the registration back when it stops.
 */
import type { LinkActionEditor, LinkActionTarget } from '@appsoftwareltd/etherpk-extension-api'

import type { ContributionRegistry } from './contribution-registry'

/** The point kind under which link actions are registered. */
export const LINK_ACTIONS_KIND = 'link-actions'

/** One button, as the editor draws and runs it. */
export interface ClientLinkAction {
    /** Under the extension's id. */
    id: string
    /** Its icon's name in the icon table: the extension's own under its id, or the Client's. */
    icon: string
    /** Its tooltip and accessible name. */
    label: string
    run(target: LinkActionTarget, editor: LinkActionEditor): void
    /** Offered only as a row of the link's Context Menu: no button is drawn for it after the link. */
    menuOnly?: boolean
}

/** One registration: the buttons after the links to one concept. */
export interface ClientLinkActions {
    /** The concept whose links (and its aliases') get the buttons. */
    concept: string
    /**
     * The buttons are about the whole line the link is on, as Flashcards' are about the Flashcard its
     * marker makes: the line's own menu (a right-click on its words), and the menu of another link in
     * it, offer them as rows too (`lineMenuActions`).
     */
    forLine?: boolean
    /** The extension's name, which a failure's console line gives. */
    extensionName: string
    actions(target: LinkActionTarget): readonly ClientLinkAction[]
    /** Hear when `actions` would answer differently. Returns the way to stop. */
    subscribe(listener: () => void): () => void
}

/** Add a registration under `id`; returns its removal. */
export function registerLinkActions(registry: ContributionRegistry, id: string, actions: ClientLinkActions): () => void {
    return registry.register(LINK_ACTIONS_KIND, id, actions)
}

/** Every registration, in the order added. */
export function listLinkActions(registry: ContributionRegistry): ClientLinkActions[] {
    return registry.list(LINK_ACTIONS_KIND).map((entry) => entry.value as ClientLinkActions)
}

/**
 * The buttons a registration answers for a link, or none when it throws: one extension's fault
 * never stops a line drawing, and the console says whose it was. An id is answered once. A second
 * button under an id the registration has already answered is left out, since a press could not
 * say which of the two it was for.
 */
export function linkActionsAt(registration: ClientLinkActions, target: LinkActionTarget): readonly ClientLinkAction[] {
    let answered: readonly ClientLinkAction[]
    try {
        answered = registration.actions(target)
    } catch (error) {
        console.error(`[link-actions] ${registration.extensionName}: the buttons after [[${target.concept}]] could not be read`, error)
        return []
    }
    const ids = new Set<string>()
    const once = answered.filter((action) => {
        if (ids.has(action.id)) return false
        ids.add(action.id)
        return true
    })
    if (once.length === answered.length) return answered
    const repeated = [...new Set(answered.map((action) => action.id).filter((id, i, all) => all.indexOf(id) !== i))]
    console.error(`[link-actions] ${registration.extensionName}: more than one button after [[${target.concept}]] has the id ${repeated.map((id) => `"${id}"`).join(', ')}. The first of each is drawn.`)
    return once
}

/**
 * Hear when a registration's answers change, and get the way to stop. A registration whose
 * `subscribe` throws is heard no more than one that has none, and one whose way to stop throws is
 * stopped as far as the caller can tell: either fault is the extension's own, reported to the
 * console with its name, and never reaches the editor that asked.
 */
export function hearLinkActions(registration: ClientLinkActions, listener: () => void): () => void {
    let stop: () => void
    try {
        stop = registration.subscribe(listener)
    } catch (error) {
        console.error(`[link-actions] ${registration.extensionName}: could not be asked to say when its buttons change`, error)
        return () => {}
    }
    return () => {
        try {
            stop()
        } catch (error) {
            console.error(`[link-actions] ${registration.extensionName}: could not be told to stop saying when its buttons change`, error)
        }
    }
}
