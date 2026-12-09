/**
 * The buttons extensions draw after a link in the editor (`view/augmentations/link-actions.ts`,
 * such as Flashcards' Review after `[[Flashcard]]`), as rows of the link's Context Menu. Tab indents
 * in the editor, so the buttons cannot be reached from the text: the menu, which Shift+F10 or the
 * menu key opens with the caret at the link, is the way to them from the keyboard. A registration
 * whose buttons are about the whole line (`forLine`, Flashcards') has them on the line's own menu
 * too, raised by a right-click anywhere on its words, as a task's rows are offered on its line.
 *
 * A menu's rows are registered once and a link's buttons are not known until its menu opens, so
 * there is a fixed run of rows, each showing the button in its place where the link has one, as
 * the spelling menu's suggestion rows do. The target carries the buttons (`actions`), read by the
 * editor as the menu opened, and a row runs what a press on its button runs.
 */
import { type CommandRegistry, type ContextMenuTarget, type ContributionRegistry, isLineTarget, isWikilinkTarget, registerContextMenuItem, type WikilinkMenuAction } from '../../surface'

/** How many of a link's buttons its menu shows. Flashcards draws one, and two registrations for one concept two. */
export const LINK_ACTION_ROWS = 6

/** The Command of the row for a link's `index`th button. */
export const linkActionCommand = (index: number) => `link.action.${index}`

/** The `index`th button of the link, or of the line, the menu was raised on, when it has one. */
function actionAt(target: unknown, index: number): WikilinkMenuAction | undefined {
    const raised = target as ContextMenuTarget | undefined
    return raised && (isWikilinkTarget(raised) || isLineTarget(raised)) ? raised.actions?.[index] : undefined
}

export function registerLinkActionRows(commands: CommandRegistry, contributions: ContributionRegistry): () => void {
    const offs: (() => void)[] = []
    for (let index = 0; index < LINK_ACTION_ROWS; index++) {
        offs.push(commands.register(linkActionCommand(index), (arg?: unknown) => actionAt(arg, index)?.run()))
        offs.push(
            registerContextMenuItem(contributions, {
                id: linkActionCommand(index),
                label: (target) => actionAt(target, index)?.label ?? '',
                command: linkActionCommand(index),
                // The button's own picture, as it is drawn after the link.
                icon: (target) => actionAt(target, index)?.icon,
                // A group of their own (the Style Guide's "Context Menu groups"): after the rows that
                // open the link (1, 2), before the rows that show something about its concept (5 on).
                // They act on this link's line, which no other row of the menu does. On a line's own
                // menu they come first, as Open in task editor (0) does on a task's line.
                order: 3 + index / 100,
                separatorBefore: index === 0,
                when: (target) => actionAt(target, index) !== undefined,
            }),
        )
    }
    return () => {
        for (const off of offs) off()
    }
}
